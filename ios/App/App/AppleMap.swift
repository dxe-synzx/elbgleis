import Capacitor
import MapKit

/// Zeigt Apples Karte genau über dem Kartenfeld der Web-App. Inhalte kommen fertig als JSON aus `src/applemap.tsx`.
@objc(AppleMapPlugin)
class AppleMapPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AppleMapPlugin"
    let jsName = "AppleMap"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "place", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "draw", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stops", returnType: CAPPluginReturnPromise)
    ]
    private var host: MapHost?

    private func run<T: Decodable>(_ call: CAPPluginCall, _ type: T.Type, _ action: @escaping @MainActor (MapHost, T) -> Void) {
        guard let value = try? JSONDecoder().decode(type, from: Data((call.getString("json") ?? "").utf8)) else {
            call.reject("Ungültige Kartendaten")
            return
        }
        DispatchQueue.main.async {
            guard let web = self.bridge?.webView else {
                call.reject("Keine Web-Ansicht")
                return
            }
            let host = self.host ?? MapHost(in: web) { [weak self] name, data in self?.notifyListeners(name, data: data) }
            self.host = host
            action(host, value)
            call.resolve()
        }
    }

    @objc func place(_ call: CAPPluginCall) { run(call, MapFrame.self) { $0.place($1) } }
    @objc func draw(_ call: CAPPluginCall) { run(call, MapScene.self) { $0.draw($1) } }
    @objc func stops(_ call: CAPPluginCall) { run(call, [MapStop].self) { $0.setStops($1) } }
}

struct MapFrame: Decodable { let x, y, width, height, round: Double }
struct MapStop: Decodable { let id, name: String; let pos: [Double] }
struct MapScene: Decodable {
    struct Line: Decodable { let path: [[Double]]; let color: String; let walk: Bool }
    struct Point: Decodable { let pos: [Double]; let label, kind, color: String }
    struct Bike: Decodable { let pos: [Double]; let name, url: String; let bikes: Int }
    let lines: [Line], points: [Point], bikes: [Bike]
    let fit: String?
    let me, dark, bikesOn: Bool
    let accent: String
}

private func lngLat(_ p: [Double]) -> CLLocationCoordinate2D {
    let c = CLLocationCoordinate2D(latitude: p.count > 1 ? p[1] : 0, longitude: p.first ?? 0)
    // Mit ungültigen Werten aus einer Datenquelle stürzt MapKit ab.
    return CLLocationCoordinate2DIsValid(c) ? c : CLLocationCoordinate2D(latitude: 0, longitude: 0)
}

private func color(_ hex: String) -> UIColor {
    let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
    return UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

final class MapPin: NSObject, MKAnnotation {
    @objc dynamic var coordinate: CLLocationCoordinate2D
    let title: String?
    let kind, value: String
    let count: Int
    let tint: UIColor
    init(_ pos: [Double], title: String, kind: String, value: String, count: Int = 0, tint: UIColor) {
        coordinate = lngLat(pos)
        self.title = title
        self.kind = kind
        self.value = value
        self.count = count
        self.tint = tint
    }
}

final class MapPath: MKPolyline {
    var tint = UIColor.gray
    var walk = false
}

@MainActor
final class MapHost: NSObject, MKMapViewDelegate {
    private let map = MKMapView()
    private let button = UIButton(type: .system)
    private let emit: (String, [String: Any]) -> Void
    private var stops: [MapStop] = []
    private var stopPins: [String: MapPin] = [:]
    private var points: [MapPin] = [], bikes: [MapPin] = []
    private var fitted: String?
    private var waiting: MapScene?
    private var accent = UIColor.systemYellow {
        didSet { if accent != oldValue { dot = Self.dot(accent) } }
    }
    private lazy var dot = Self.dot(accent)

    init(in web: UIView, emit: @escaping (String, [String: Any]) -> Void) {
        self.emit = emit
        super.init()
        map.delegate = self
        map.isHidden = true
        map.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 51.05, longitude: 13.738), span: MKCoordinateSpan(latitudeDelta: 0.05, longitudeDelta: 0.05))
        // Eigene Haltestellen statt der von Apple, sonst stünden sie doppelt da.
        map.pointOfInterestFilter = MKPointOfInterestFilter(excluding: [.publicTransport])
        map.clipsToBounds = true
        map.layer.maskedCorners = [.layerMinXMaxYCorner, .layerMaxXMaxYCorner]
        // Apples Zeichen und Hinweis dürfen nicht in den runden Ecken verschwinden.
        map.layoutMargins = UIEdgeInsets(top: 8, left: 18, bottom: 10, right: 18)
        web.addSubview(map)
        button.setTitle("MOBIbike", for: .normal)
        button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        button.layer.cornerRadius = 22
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addAction(UIAction { [weak self] _ in self?.emit("bikes", [:]) }, for: .touchUpInside)
        map.addSubview(button)
        NSLayoutConstraint.activate([
            button.leadingAnchor.constraint(equalTo: map.safeAreaLayoutGuide.leadingAnchor, constant: 10),
            button.topAnchor.constraint(equalTo: map.safeAreaLayoutGuide.topAnchor, constant: 10),
            button.heightAnchor.constraint(equalToConstant: 44),
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 110)
        ])
    }

    func place(_ f: MapFrame) {
        map.isHidden = f.width < 1 || f.height < 1
        guard !map.isHidden else { return }
        map.frame = CGRect(x: f.x, y: f.y, width: f.width, height: f.height)
        map.layer.cornerRadius = f.round
        if let scene = waiting { fit(scene) }
    }

    func setStops(_ list: [MapStop]) {
        stops = list
        showStops()
    }

    func draw(_ s: MapScene) {
        map.overrideUserInterfaceStyle = s.dark ? .dark : .light
        map.showsUserLocation = s.me
        accent = color(s.accent)
        for pin in stopPins.values { map.view(for: pin)?.image = dot }
        button.backgroundColor = s.bikesOn ? accent : .secondarySystemBackground
        button.setTitleColor(s.bikesOn ? .black : .label, for: .normal)
        button.accessibilityTraits = s.bikesOn ? [.button, .selected] : .button

        map.removeOverlays(map.overlays)
        for line in s.lines {
            let coordinates = line.path.map(lngLat)
            let path = MapPath(coordinates: coordinates, count: coordinates.count)
            path.tint = color(line.color)
            path.walk = line.walk
            map.addOverlay(path)
        }

        let next = s.points.map { MapPin($0.pos, title: $0.label, kind: $0.kind, value: "", tint: color($0.color)) }
        if next.map({ $0.kind + ($0.title ?? "") }) == points.map({ $0.kind + ($0.title ?? "") }) {
            // Gleiche Marken nur verschieben, damit Fahrzeuge nicht flackern.
            for (old, new) in zip(points, next) { old.coordinate = new.coordinate }
        } else {
            map.removeAnnotations(points)
            points = next
            map.addAnnotations(points)
        }

        map.removeAnnotations(bikes)
        bikes = s.bikes.map { MapPin($0.pos, title: "\($0.name): \($0.bikes)", kind: "bike", value: $0.url, count: $0.bikes, tint: $0.bikes > 0 ? .systemGreen : .systemGray) }
        map.addAnnotations(bikes)
        fit(s)
    }

    private func fit(_ s: MapScene) {
        waiting = nil
        guard let key = s.fit else { fitted = nil; return }
        guard key != fitted else { return }
        guard !map.isHidden, map.bounds.height > 0 else { waiting = s; return }
        let all = (s.lines.flatMap { $0.path } + s.points.map { $0.pos }).map { MKMapPoint(lngLat($0)) }
        guard let first = all.first else { return }
        fitted = key
        var rect = all.reduce(MKMapRect(origin: first, size: MKMapSize(width: 0, height: 0))) { $0.union(MKMapRect(origin: $1, size: MKMapSize(width: 0, height: 0))) }
        // Ein einzelner Punkt soll nicht bis auf Hausebene heranzoomen.
        let least = 600 * MKMapPointsPerMeterAtLatitude(first.coordinate.latitude)
        rect = rect.insetBy(dx: min(0, (rect.width - least) / 2), dy: min(0, (rect.height - least) / 2))
        let pad = min(60, map.bounds.height / 6)
        map.setVisibleMapRect(rect, edgePadding: UIEdgeInsets(top: pad, left: pad, bottom: pad, right: pad), animated: !UIAccessibility.isReduceMotionEnabled)
    }

    /// Kleines Zeichen in einer Trefferfläche nach Apples Mindestmaß.
    private static func dot(_ tint: UIColor) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 44, height: 44)).image { _ in
            let circle = UIBezierPath(ovalIn: CGRect(x: 16, y: 16, width: 12, height: 12))
            tint.setFill()
            circle.fill()
            UIColor.black.setStroke()
            circle.lineWidth = 2
            circle.stroke()
        }
    }

    /// Nur Haltestellen im Ausschnitt, und erst wenn sie sich unterscheiden lassen.
    private func showStops() {
        let rect = map.visibleMapRect, near = min(map.region.span.latitudeDelta, map.region.span.longitudeDelta) < 0.06
        let visible = near ? stops.filter { rect.contains(MKMapPoint(lngLat($0.pos))) } : []
        let ids = Set(visible.map { $0.id })
        for (id, pin) in stopPins where !ids.contains(id) {
            map.removeAnnotation(pin)
            stopPins[id] = nil
        }
        for stop in visible where stopPins[stop.id] == nil {
            let pin = MapPin(stop.pos, title: stop.name, kind: "stop", value: stop.id, tint: accent)
            stopPins[stop.id] = pin
            map.addAnnotation(pin)
        }
    }

    func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        showStops()
        let r = map.region
        emit("moved", ["bounds": [r.center.longitude - r.span.longitudeDelta / 2, r.center.latitude - r.span.latitudeDelta / 2, r.center.longitude + r.span.longitudeDelta / 2, r.center.latitude + r.span.latitudeDelta / 2]])
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let path = overlay as? MapPath else { return MKOverlayRenderer(overlay: overlay) }
        let line = MKPolylineRenderer(polyline: path)
        line.strokeColor = path.tint
        line.lineWidth = path.walk ? 4 : 6
        line.lineCap = .round
        line.lineJoin = .round
        if path.walk { line.lineDashPattern = [0.1, 8] }
        return line
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        // Nahe Radstationen fasst die Karte zusammen, die Zahl ist die Summe der Räder.
        if let cluster = annotation as? MKClusterAnnotation {
            let count = cluster.memberAnnotations.reduce(0) { $0 &+ (($1 as? MapPin)?.count ?? 0) }
            cluster.title = "MOBIbike: \(count)"
            return bikeView(mapView, cluster, count)
        }
        guard let pin = annotation as? MapPin else { return nil }
        if pin.kind == "bike" { return bikeView(mapView, pin, pin.count) }
        if pin.kind == "stop" {
            let view = mapView.dequeueReusableAnnotationView(withIdentifier: "stop") ?? MKAnnotationView(annotation: pin, reuseIdentifier: "stop")
            view.annotation = pin
            view.image = dot
            view.displayPriority = .defaultLow
            return view
        }
        let view = mapView.dequeueReusableAnnotationView(withIdentifier: "marker") as? MKMarkerAnnotationView ?? MKMarkerAnnotationView(annotation: pin, reuseIdentifier: "marker")
        view.annotation = pin
        view.markerTintColor = pin.tint
        view.displayPriority = .required
        view.glyphText = pin.kind == "vehicle" ? pin.title : nil
        view.glyphImage = pin.kind == "vehicle" ? nil : UIImage(systemName: pin.kind == "person" ? "person.fill" : "mappin")
        view.titleVisibility = pin.kind == "vehicle" ? .hidden : .visible
        return view
    }

    private func bikeView(_ mapView: MKMapView, _ annotation: MKAnnotation, _ count: Int) -> MKAnnotationView {
        // Gruppen brauchen eigene Ansichten: Wiederverwendet MapKit eine mit einzelner Station als Gruppe, stürzt die App ab.
        let id = annotation is MKClusterAnnotation ? "bikes" : "bike"
        let view = mapView.dequeueReusableAnnotationView(withIdentifier: id) as? MKMarkerAnnotationView ?? MKMarkerAnnotationView(annotation: annotation, reuseIdentifier: id)
        view.annotation = annotation
        view.clusteringIdentifier = annotation is MKClusterAnnotation ? nil : "bike"
        view.markerTintColor = count > 0 ? .systemGreen : .systemGray
        view.glyphText = String(count)
        view.titleVisibility = .hidden
        view.subtitleVisibility = .hidden
        view.displayPriority = .defaultHigh
        return view
    }

    func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        if let cluster = view.annotation as? MKClusterAnnotation {
            mapView.deselectAnnotation(cluster, animated: false)
            mapView.showAnnotations(cluster.memberAnnotations, animated: !UIAccessibility.isReduceMotionEnabled)
            return
        }
        guard let pin = view.annotation as? MapPin else { return }
        mapView.deselectAnnotation(pin, animated: false)
        if pin.kind == "stop" || pin.kind == "bike" { emit("tap", ["kind": pin.kind, "value": pin.value]) }
    }
}
