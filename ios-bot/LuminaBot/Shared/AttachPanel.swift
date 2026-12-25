import SwiftUI
import PhotosUI
import AVFoundation
import UIKit

// The panel under the message box: your photos, or the camera, where the
// keyboard would be. Both iPhone apps carry this file and it must be the
// same in both (test/ios-shared.test.js).

/// Which panel is open, for which message box. While one is open the screen
/// doesn't make room for the keyboard (`keyboardCoversPanel`): the keyboard
/// slides over the panel, or off it, and the message box stays where it is.
@MainActor
@Observable
final class AttachDock {
    enum Kind { case photos, camera }

    static let shared = AttachDock()

    private(set) var kind: Kind?
    private var owner: UUID?
    /// The panel's room above the bottom safe area: the keyboard's, once
    /// it has been up, else what it is on most iPhones.
    private(set) var height: CGFloat = 302
    /// How far the keyboard reaches above the bottom safe area right now.
    @ObservationIgnored private var keyboard: CGFloat = 0
    @ObservationIgnored private var lastKeyboard: CGFloat = 0
    /// The keyboard is on its way up over the panel.
    @ObservationIgnored private var leaving = false

    var isOpen: Bool { kind != nil }

    func kind(for id: UUID) -> Kind? { owner == id ? kind : nil }

    /// The room the panel takes right now.
    func room(for id: UUID) -> CGFloat { owner == id && kind != nil ? height : 0 }

    static var window: UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first { $0.isKeyWindow }
    }

    static var bottomInset: CGFloat { window?.safeAreaInsets.bottom ?? 0 }

    static var motion: Animation {
        let still = UIAccessibility.isReduceMotionEnabled || UserDefaults.standard.bool(forKey: "set.reduceMotion")
        return still ? .easeOut(duration: 0.16) : .smooth(duration: 0.34)
    }

    static func tap() {
        guard UserDefaults.standard.object(forKey: "set.haptics") as? Bool ?? true else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
    }

    private init() {
        listen(UIResponder.keyboardWillShowNotification) { $0.keyboardComes($1) }
        listen(UIResponder.keyboardWillHideNotification) { dock, _ in
            dock.keyboard = 0
            dock.leaving = false
        }
        listen(UIResponder.keyboardDidShowNotification) { dock, _ in
            // The keyboard covers the panel now, and takes over its room.
            if dock.leaving { dock.atOnce { dock.clear() } }
        }
    }

    func open(_ new: Kind, for id: UUID) {
        let typing = keyboard > Self.realKeyboard
        let screen = Self.window?.bounds.height ?? 800
        let wanted = lastKeyboard > 0 ? lastKeyboard : 302
        let room = typing ? keyboard : min(max(wanted, 260), screen * 0.5)
        let change = { [self] in
            height = room
            owner = id
            kind = new
        }
        leaving = false
        // With the keyboard up, the panel is there behind it as it goes down.
        if typing { atOnce(change) } else { withAnimation(Self.motion) { change() } }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    func close() {
        guard isOpen, !leaving else { return }
        withAnimation(Self.motion) { clear() }
    }

    private func clear() {
        kind = nil
        owner = nil
        leaving = false
    }

    /// Less than this is the thin bar a hardware keyboard shows.
    private static let realKeyboard: CGFloat = 150

    private func keyboardComes(_ note: Notification) {
        guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
              let window = Self.window else { return }
        let frame = window.convert(end, from: window.screen.coordinateSpace)
        keyboard = max(0, window.bounds.intersection(frame).height - window.safeAreaInsets.bottom)
        if keyboard > Self.realKeyboard { lastKeyboard = keyboard }
        guard isOpen else { return }
        leaving = true
        // A keyboard of another height: the message box ends up on top of it.
        if height != keyboard { withAnimation(.easeOut(duration: 0.25)) { height = keyboard } }
    }

    private func atOnce(_ change: () -> Void) {
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t, change)
    }

    private func listen(_ name: Notification.Name, _ act: @escaping @MainActor (AttachDock, Notification) -> Void) {
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated { if let self { act(self, note) } }
        }
    }
}

/// One message box's panel: what's picked in it, and what the camera took.
/// AttachButton turns both into attachments.
@MainActor
@Observable
final class AttachPanel {
    let id = UUID()
    /// The photos ticked in the picker.
    var picks: [PhotosPickerItem] = []
    /// The attachment each ticked photo became.
    var made: [String: String] = [:]
    /// How many photos can be ticked, those already ticked included.
    var most = 1
    /// No more photos fit in this message.
    var full = false
    /// Photos the camera took, until they're attached.
    var shots: [Data] = []
    /// The whole library, with albums and search, in a sheet.
    var showLibrary = false
    /// iPhone's own camera, full screen.
    var showCamera = false
    /// On a call the camera stays in the panel, beside the talk.
    var onCall = false

    var isOpen: Bool { AttachDock.shared.kind(for: id) != nil }

    func open(_ kind: AttachDock.Kind) { AttachDock.shared.open(kind, for: id) }

    func close() { if isOpen { AttachDock.shared.close() } }

    static func key(_ item: PhotosPickerItem) -> String { item.itemIdentifier ?? String(item.hashValue) }
}

/// Where the panel goes: right under the message box.
struct AttachPanelSlot: View {
    let panel: AttachPanel
    /// The message box's own side margin.
    var side: CGFloat = 10
    /// How far to move up, past what's under the message box.
    var lift: CGFloat = 0
    /// Room left under the panel, at the edge of the screen.
    private static let margin: CGFloat = 8

    var body: some View {
        let dock = AttachDock.shared
        Color.clear
            .frame(height: dock.room(for: panel.id))
            .overlay(alignment: .top) {
                if let kind = dock.kind(for: panel.id) {
                    card(kind)
                        .frame(height: dock.height + AttachDock.bottomInset - Self.margin + lift)
                        .padding(.horizontal, side)
                        .offset(y: -lift)
                        // It goes down with the message box, not after it.
                        .transition(.asymmetric(insertion: .opacity, removal: .move(edge: .bottom).combined(with: .opacity)))
                }
            }
            .onDisappear { panel.close() }
    }

    /// Round like the message box on top, like the screen's corners below.
    private var shape: UnevenRoundedRectangle {
        let low: CGFloat = AttachDock.bottomInset > 0 ? 44 : 26
        return UnevenRoundedRectangle(topLeadingRadius: 26, bottomLeadingRadius: low,
                                      bottomTrailingRadius: low, topTrailingRadius: 26, style: .continuous)
    }

    @ViewBuilder private var tried: some View {
        switch UserDefaults.standard.string(forKey: "try.bar") {
        case "a": PhotoPane(panel: panel).statusBarHidden(false)
        case "b": KeepsStatusBar(content: PhotoPane(panel: panel))
        default: PhotoPane(panel: panel)
        }
    }

    private func card(_ kind: AttachDock.Kind) -> some View {
        ZStack {
            Theme.surface
            switch kind {
            case .photos: tried.transition(.opacity)
            case .camera: CameraPane(panel: panel).transition(.opacity)
            }
        }
        .clipShape(shape)
        .overlay(shape.stroke(Theme.edge, lineWidth: 1).allowsHitTesting(false))
        .contentShape(shape)
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape) { panel.close() }
    }
}

/// Apple's own photo picker, set into the panel. It shows every photo, and
/// Lumina only gets the ones you tick, so there's nothing to allow first.
private struct PhotoPane: View {
    let panel: AttachPanel

    var body: some View {
        @Bindable var panel = panel
        PhotosPicker(selection: $panel.picks, maxSelectionCount: panel.most,
                     selectionBehavior: .continuousAndOrdered, matching: .images, photoLibrary: .shared()) {
            Text("Photos")
        }
        .photosPickerStyle(.inline)
        .photosPickerDisabledCapabilities([.collectionNavigation, .search, .selectionActions, .stagingArea])
        .photosPickerAccessoryVisibility(.hidden, edges: .all)
        // The picker leaves a strip free on top; the photos start at the panel's edge.
        .padding(.top, -10)
        .overlay(alignment: .bottomTrailing) {
            PanelButton(icon: "rectangle.stack", label: "All photos") { panel.showLibrary = true }
                .padding(14)
        }
    }
}

/// Apple's picker hides the clock and battery when a screen asks it about
/// them, as Lumina Bot's tabs do. This stands in between and keeps them.
private struct KeepsStatusBar<Content: View>: UIViewControllerRepresentable {
    let content: Content

    final class Host: UIHostingController<Content> {
        override var childForStatusBarHidden: UIViewController? { nil }
        override var childForStatusBarStyle: UIViewController? { nil }
        override var prefersStatusBarHidden: Bool { false }
        override var preferredStatusBarStyle: UIStatusBarStyle { .default }
    }

    func makeUIViewController(context: Context) -> Host {
        let host = Host(rootView: content)
        host.view.backgroundColor = .clear
        host.safeAreaRegions = []
        return host
    }

    func updateUIViewController(_ host: Host, context: Context) { host.rootView = content }
}

/// A round button on top of the photos or the camera's picture.
private struct PanelButton: View {
    let icon: String
    let label: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .background(Circle().fill(.black.opacity(0.5)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(label))
    }
}

// MARK: - Camera

/// The camera, live in the panel: take a photo, turn it around, or open
/// iPhone's full screen camera.
private struct CameraPane: View {
    let panel: AttachPanel
    @State private var camera = PanelCamera()
    @State private var blink = false
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Color.black
            picture
            Color.black.opacity(blink ? 0.7 : 0).allowsHitTesting(false)
            if camera.state == .on { controls }
        }
        .environment(\.colorScheme, .dark)
        .task { await camera.start() }
        .onDisappear { camera.stop() }
        // iPhone's own camera needs it for itself.
        .onChange(of: panel.showCamera) { _, on in
            if on { camera.stop() } else { Task { await camera.start() } }
        }
        // Back from Settings, where the camera may have been turned on.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, !panel.showCamera { Task { await camera.start() } }
        }
    }

    @ViewBuilder private var picture: some View {
        switch camera.state {
        case .starting: ProgressView().tint(.white)
        case .on:
            if DemoMode.isOn {
                Color.clear.overlay { Image(uiImage: PanelCamera.sample).resizable().scaledToFill() }.clipped()
            } else {
                CameraScreen(camera: camera)
            }
        case .denied:
            note("Camera access is off. Turn it on in Settings to take a photo here.") {
                Button("Open Settings") {
                    if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
                }
                .font(.system(size: 15, weight: .semibold))
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .tint(.white)
            }
        case .missing: note("The camera isn't available right now.") { EmptyView() }
        }
    }

    private func note<Extra: View>(_ text: LocalizedStringKey, @ViewBuilder extra: () -> Extra) -> some View {
        VStack(spacing: 14) {
            Image(systemName: "camera").font(.system(size: 26))
            Text(text)
                .font(.system(size: 15))
                .multilineTextAlignment(.center)
            extra()
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 36)
    }

    private var controls: some View {
        VStack {
            Spacer(minLength: 0)
            HStack {
                if panel.onCall {
                    Color.clear.frame(width: 44, height: 44)
                } else {
                    PanelButton(icon: "arrow.up.left.and.arrow.down.right", label: "Full screen camera") { panel.showCamera = true }
                }
                Spacer()
                shutter
                Spacer()
                PanelButton(icon: "arrow.triangle.2.circlepath", label: "Switch camera") { Task { await camera.turn() } }
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 20)
        }
    }

    private var shutter: some View {
        Button(action: take) {
            Circle().fill(.white)
                .frame(width: 58, height: 58)
                .padding(5)
                .overlay(Circle().strokeBorder(.white, lineWidth: 3))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(panel.full || camera.taking)
        .opacity(panel.full ? 0.35 : 1)
        .accessibilityLabel(Text("Take photo"))
    }

    private func take() {
        AttachDock.tap()
        blink = true
        withAnimation(.easeOut(duration: 0.3)) { blink = false }
        camera.take { data in panel.shots.append(data) }
    }
}

/// The camera behind the panel. It runs only while the panel shows it.
@MainActor
@Observable
final class PanelCamera {
    enum State { case starting, on, denied, missing }

    private(set) var state: State = .starting
    private(set) var taking = false
    @ObservationIgnored private var front = false
    @ObservationIgnored private var wanted = false
    @ObservationIgnored private let engine = CameraEngine()
    @ObservationIgnored private var device: AVCaptureDevice?
    @ObservationIgnored private var rotation: AVCaptureDevice.RotationCoordinator?
    @ObservationIgnored private var watch: NSKeyValueObservation?
    @ObservationIgnored private weak var layer: AVCaptureVideoPreviewLayer?

    var session: AVCaptureSession { engine.session }

    func start() async {
        wanted = true
        if DemoMode.isOn {
            state = DemoMode.screen == "attach-camera-off" ? .denied : .on
            return
        }
        guard await AVCaptureDevice.requestAccess(for: .video) else { state = .denied; return }
        let found = await engine.start(front: front)
        // Closed while it was starting.
        guard wanted else { engine.stop(); return }
        device = found
        state = found == nil ? .missing : .on
        level()
    }

    func stop() {
        wanted = false
        engine.stop()
    }

    func turn() async {
        guard !taking else { return }
        front.toggle()
        await start()
    }

    /// Takes what the panel shows, not the wider picture around it.
    func take(_ done: @escaping (Data) -> Void) {
        guard !taking else { return }
        if DemoMode.isOn {
            if let data = Self.sample.jpegData(compressionQuality: 0.9) { done(data) }
            return
        }
        taking = true
        let shown = layer.map { $0.metadataOutputRectConverted(fromLayerRect: $0.bounds) }
        let angle = rotation?.videoRotationAngleForHorizonLevelCapture ?? 90
        engine.take(angle: angle, part: shown) { data in
            Task { @MainActor in
                self.taking = false
                if let data { done(data) }
            }
        }
    }

    func show(on layer: AVCaptureVideoPreviewLayer) {
        self.layer = layer
        level()
    }

    /// Keeps the picture upright as the iPhone turns.
    private func level() {
        guard let device, let layer else { return }
        let r = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: layer)
        rotation = r
        watch = r.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak layer] r, _ in
            let angle = r.videoRotationAngleForHorizonLevelPreview
            DispatchQueue.main.async {
                guard let link = layer?.connection, link.isVideoRotationAngleSupported(angle) else { return }
                link.videoRotationAngle = angle
            }
        }
    }

    /// Screenshot mode: the Simulator has no camera, so this stands in.
    static let sample: UIImage = {
        let size = CGSize(width: 900, height: 760)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let sky = [UIColor(red: 0.16, green: 0.2, blue: 0.42, alpha: 1).cgColor, UIColor(red: 0.95, green: 0.62, blue: 0.45, alpha: 1).cgColor]
            if let g = CGGradient(colorsSpace: nil, colors: sky as CFArray, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: 560), options: .drawsAfterEndLocation)
            }
            UIColor(red: 1, green: 0.9, blue: 0.75, alpha: 1).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 560, y: 260, width: 150, height: 150))
            UIColor(red: 0.12, green: 0.14, blue: 0.24, alpha: 1).setFill()
            let hills = UIBezierPath()
            hills.move(to: CGPoint(x: 0, y: 520))
            hills.addCurve(to: CGPoint(x: 900, y: 470), controlPoint1: CGPoint(x: 280, y: 330), controlPoint2: CGPoint(x: 560, y: 640))
            hills.addLine(to: CGPoint(x: 900, y: 760))
            hills.addLine(to: CGPoint(x: 0, y: 760))
            hills.fill()
        }
    }()
}

/// The capture session, on its own queue: starting it can take a moment.
final class CameraEngine: NSObject, AVCapturePhotoCaptureDelegate, @unchecked Sendable {
    let session = AVCaptureSession()
    private let output = AVCapturePhotoOutput()
    private let queue = DispatchQueue(label: "lumina.panel-camera")
    private var input: AVCaptureDeviceInput?
    private var part: CGRect?
    private var done: ((Data?) -> Void)?

    func start(front: Bool) async -> AVCaptureDevice? {
        await withCheckedContinuation { next in
            queue.async {
                let device = self.use(front ? .front : .back)
                if device != nil, !self.session.isRunning { self.session.startRunning() }
                next.resume(returning: device)
            }
        }
    }

    func stop() {
        queue.async {
            if self.session.isRunning { self.session.stopRunning() }
            self.finish(nil)
        }
    }

    private func use(_ side: AVCaptureDevice.Position) -> AVCaptureDevice? {
        if let input, input.device.position == side { return input.device }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: side) ?? AVCaptureDevice.default(for: .video),
              let new = try? AVCaptureDeviceInput(device: device) else { return input?.device }
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        // Pictures only: a call's sound is left alone.
        session.automaticallyConfiguresApplicationAudioSession = false
        if session.canSetSessionPreset(.photo) { session.sessionPreset = .photo }
        let old = input
        if let old { session.removeInput(old) }
        guard session.canAddInput(new) else {
            if let old { session.addInput(old) }
            return old?.device
        }
        session.addInput(new)
        input = new
        if session.outputs.isEmpty, session.canAddOutput(output) { session.addOutput(output) }
        return device
    }

    func take(angle: CGFloat, part: CGRect?, done: @escaping (Data?) -> Void) {
        queue.async {
            guard self.done == nil, self.session.isRunning,
                  let link = self.output.connection(with: .video), link.isActive else { done(nil); return }
            if link.isVideoRotationAngleSupported(angle) { link.videoRotationAngle = angle }
            self.part = part
            self.done = done
            let jpeg = self.output.availablePhotoCodecTypes.contains(.jpeg)
            let settings = jpeg ? AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg]) : AVCapturePhotoSettings()
            self.output.capturePhoto(with: settings, delegate: self)
        }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = error == nil ? photo.fileDataRepresentation() : nil
        queue.async { self.finish(data.map { Self.cut($0, to: self.part) }) }
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor settings: AVCaptureResolvedPhotoSettings, error: Error?) {
        if error != nil { queue.async { self.finish(nil) } }
    }

    private func finish(_ data: Data?) {
        let tell = done
        done = nil
        part = nil
        tell?(data)
    }

    /// The part of a photo the panel showed. `part` is in the camera's own
    /// direction (0 to 1), as the pixels are; the way up is kept beside them.
    static func cut(_ data: Data, to part: CGRect?) -> Data {
        guard let part, let photo = UIImage(data: data), let pixels = photo.cgImage else { return data }
        let shown = part.intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
        guard !shown.isNull, shown.width > 0.1, shown.height > 0.1 else { return data }
        let w = CGFloat(pixels.width), h = CGFloat(pixels.height)
        let box = CGRect(x: shown.minX * w, y: shown.minY * h, width: shown.width * w, height: shown.height * h).integral
        guard let piece = pixels.cropping(to: box) else { return data }
        return UIImage(cgImage: piece, scale: 1, orientation: photo.imageOrientation).jpegData(compressionQuality: 0.9) ?? data
    }
}

/// The camera's live picture.
private struct CameraScreen: UIViewRepresentable {
    let camera: PanelCamera

    final class Screen: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var video: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    func makeUIView(context: Context) -> Screen {
        let v = Screen()
        v.video.videoGravity = .resizeAspectFill
        v.video.session = camera.session
        camera.show(on: v.video)
        return v
    }

    func updateUIView(_ uiView: Screen, context: Context) {}
}

// MARK: - On the screens around it

extension View {
    /// Around a screen with a panel in it: while the panel is open, the
    /// keyboard goes over it instead of pushing everything up.
    func keyboardCoversPanel() -> some View { modifier(KeyboardCoversPanel()) }

    /// A tap here puts the photo or camera panel away, as it does the keyboard.
    func tapClosesAttachPanel() -> some View { modifier(TapClosesAttachPanel()) }
}

private struct KeyboardCoversPanel: ViewModifier {
    func body(content: Content) -> some View {
        content.ignoresSafeArea(AttachDock.shared.isOpen ? .keyboard : [], edges: .bottom)
    }
}

private struct TapClosesAttachPanel: ViewModifier {
    func body(content: Content) -> some View {
        content.simultaneousGesture(TapGesture().onEnded { AttachDock.shared.close() },
                                    including: AttachDock.shared.isOpen ? .all : .subviews)
    }
}
