// Moonlight Web Client: your settings. The installer never overwrites this file once it exists.
window.MLX_CONFIG = {
  // Displays for the stream menu's Display switcher.
  //   name: label on the button
  //   key:  F-key the host uses for that display (Ctrl+Alt+Shift+F<n>). In Apollo/Sunshine, F1 is the
  //         first display in its list, F2 the second, and so on.
  //   x:    optional, the display's left edge in Windows desktop coordinates (sorts buttons left to right)
  //   w, h: optional, resolution shown under the name
  // Leave the list empty ([]) to hide the Display section.
  monitors: [
    { name: "Display 1", key: "F1", x: 0, w: 1920, h: 1080 },
    { name: "Display 2", key: "F2", x: 1920, w: 1920, h: 1080 },
  ],
};
