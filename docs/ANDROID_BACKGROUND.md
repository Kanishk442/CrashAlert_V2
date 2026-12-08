# Background detection (not built in this repo)

Browsers pause sensors when the tab is hidden, so the web app works only while the screen is on. To detect crashes with the screen off you need a native wrapper. This is the one Phase 2 idea I did **not** implement or test, because it needs the Android toolchain and a device.

Recommended path (about two days):

1. `npm i @capacitor/core @capacitor/android` in `client/`, `npx cap init CrashAlert app.crashalert`, point `webDir` at `dist`.
2. Add a foreground service (type `location`) with a persistent notification, and register accelerometer/gyroscope listeners in native code (`SensorManager`, ~50 Hz) there rather than in the WebView.
3. Port the feature builder (`client/src/hgb.js`, ~60 lines) to Kotlin, or keep it in JS and feed samples to the WebView via a Capacitor plugin.
4. Request `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `POST_NOTIFICATIONS`; ask users to exempt the app from battery optimisation.
5. Re-verify the model on native sensor data: Android's `TYPE_ACCELEROMETER` differs from the browser's `devicemotion` values.
