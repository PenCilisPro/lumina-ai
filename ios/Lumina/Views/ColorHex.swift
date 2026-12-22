import SwiftUI

/// Not in Theme.swift: that file is the same in both iPhone apps, and Lumina
/// Bot already has this in LumiWidgets/Mascot.swift, which its widget shares.
extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255)
    }
}
