import Capacitor
import UIKit

/// Custom Capacitor 7 Bridge ViewController for HK Drive Sim.
///
/// App-local iOS plugins in Capacitor 7 MUST be registered explicitly inside
/// `capacitorDidLoad()` (https://capacitorjs.com/docs/v7/ios/custom-code).
/// Set the root view controller's Custom Class in `ios/App/App/Base.lproj/Main.storyboard`
/// from `CAPBridgeViewController` to `ViewController` (Module: `App`).
class ViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(HkDriveHapticsPlugin())
    }
}
