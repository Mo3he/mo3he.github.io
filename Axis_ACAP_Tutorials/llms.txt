# ACAP for AI assistants

ACAP is the app platform of Axis network devices (cameras and other Axis hardware): you build a small Linux program, package it as an `.eap` file, and install it on the device, where it can use video, events, settings and AI. This page is for AI coding assistants. Read it before you write an ACAP app for someone, so the code builds and runs on a real Axis device the first time.

Every rule below comes from the free "Learn ACAP" tutorials. The link after a rule is the lesson that shows it. The base is <https://axis.mohome.net/>, and `Repo` is the tutorial track: `Axis_ACAP_Tutorials` (Foundations), `Axis_ACAP_Tutorial_CV`, `Axis_ACAP_Tutorial_OpenCV`, `Axis_ACAP_Tutorial_Overlays`, `Axis_ACAP_Tutorial_IoT`, `Axis_ACAP_Tutorial_IO`, `Axis_ACAP_Tutorial_Industrial`, `Axis_ACAP_Tutorial_Storage` and `Axis_ACAP_Tutorial_WebApps`.

## Build

1. Build only inside the ACAP Native SDK container: `docker.io/axisecp/acap-native-sdk:12.10.0-<arch>-ubuntu24.04`, with Docker or Podman. Never install a compiler, the SDK or libraries on the host. [Foundations 1](https://axis.mohome.net/Axis_ACAP_Tutorials/01-hello/)
2. `<arch>` is `aarch64` (most devices) or `armv7hf` (older 32-bit devices). Build both if the app should run on both.
3. The package is made by `acap-build .` after `. /opt/axis/acapsdk/environment-setup*`. Copy the package out of `/opt/app` in the image. The SDK image only exists for x86-64, so on ARM computers use `--platform linux/amd64`.
4. An app folder has `manifest.json`, a `Makefile` (libraries in `PKGS`, flags from `pkg-config`), a `LICENSE` and the code. Add a library by its pkg-config name.
5. Compile with `-Wall -Wextra -Werror`. Fix warnings, never remove the flags. Check every return value and every `GError`, and log the reason of each failure.

## Use the real API signatures

1. Don't write SDK calls from memory: APIs changed between SDK versions, and a made-up function only fails at build time. Copy the headers out of the container and read the exact declaration first.
2. Copy them like this (nothing is installed on the host), then read `.sdk/aarch64/include/`:

   ```sh
   docker run --rm --platform linux/amd64 -v "$PWD/.sdk:/out" \
     docker.io/axisecp/acap-native-sdk:12.10.0-aarch64-ubuntu24.04 \
     sh -c 'cp -r /opt/axis/acapsdk/sysroots/aarch64/usr/include /out/'
   ```

   The headers are in `/opt/axis/acapsdk/sysroots/<arch>/usr/include` in the image. The tutorial's `tools/sdk-headers.sh` does the same (and skips the large Boost and TensorFlow folders). [Foundations 6](https://axis.mohome.net/Axis_ACAP_Tutorials/06-ai/)
3. Where the headers are: `axsdk/ax_parameter/ax_parameter.h`, `axsdk/axevent/`, `vdo/vdo-stream.h`, `larod.h`, `axoverlay2.h`, `bbox.h`. Other libraries (OpenCV, open62541) are not there: use their own documentation.
4. Official docs: <https://developer.axis.com/acap/> and the examples at <https://github.com/AxisCommunications/acap-native-sdk-examples>.

## The manifest

1. `manifest.json` uses `"schemaVersion": "2.0.0"`. Apps run as their own non-root user: do not add a `user` field. [Foundations 1](https://axis.mohome.net/Axis_ACAP_Tutorials/01-hello/)
2. `appName` has no spaces and must match the program file the `Makefile` builds. A new `appName` installs a second app next to the old one, so keep it once chosen.
3. `friendlyName` uses only letters, digits, spaces, `-` and `_`. A colon breaks the package file name.
4. Set `vendor`, `vendorId` and `vendorUrl`. On AXIS OS 13 the `vendorId` must match the device's Developer Mode app. A package with a different vendorId than the installed copy fails with error 27 (replace) or 53 (AXIS OS 13 install).
5. `compatibleOsVersions` is `[{ "min": "11.11", "max": "13" }]`. Apps that need Axoverlay 2 use `"min": "12.10.68"`.
6. `runMode`: `respawn` for apps that keep running (the device restarts them), `never` for a program that runs once.
7. Settings go in `configuration.paramConfig`, for example `{ "name": "Interval", "default": "10", "type": "int:min=1;max=3600" }`. Types seen in the lessons: `string`, `password`, `int:min=..;max=..`, `bool:no,yes` and `enum`. [Foundations 2](https://axis.mohome.net/Axis_ACAP_Tutorials/02-parameters/)
8. The device keeps a setting's definition when you upgrade an app. After you change an `enum` list, remove the app and install it again. [Overlays 2](https://axis.mohome.net/Axis_ACAP_Tutorial_Overlays/02-values/)
9. Don't save line breaks in a setting: AXIS OS stores them but can't read them back at the next install, so the upgrade fails. Anyone with an operator account can read every setting, so don't keep secrets there you can avoid.
10. `resources` ask for permissions. Video needs `"linux": {"user": {"groups": ["video"]}}`; an AI accelerator `"deepLearningProcessor": {"enabled": true, "required": false}`; overlays `"overlay": {"enabled": true, "required": true}`; VAPIX access `"dbus": {"requiredMethods": ["com.axis.HTTPConf1.VAPIXServiceAccounts1.GetCredentials"]}`. Without the `video` group the app can't read video. [CV 1](https://axis.mohome.net/Axis_ACAP_Tutorial_CV/01-frames/)
11. A web page is `settingPage` (a file in `app/html/`) plus `reverseProxy`: `{ "apiPath": "api", "target": "http://127.0.0.1:2300", "access": "admin" }`. [Foundations 4](https://axis.mohome.net/Axis_ACAP_Tutorials/04-web-ui/)

## The main loop and threads

1. Use a GLib main loop: `g_main_loop_run()`, timers with `g_timeout_add_seconds()`, and `g_unix_signal_add()` for `SIGTERM` and `SIGINT` to quit cleanly. [Foundations 2](https://axis.mohome.net/Axis_ACAP_Tutorials/02-parameters/)
2. Only the main thread touches axparameter and axevent (and Axoverlay). Network threads (a socket service, Paho MQTT) copy their data and hand it over with `g_idle_add()` or `g_timeout_add()`. [IoT 2](https://axis.mohome.net/Axis_ACAP_Tutorial_IoT/02-mqtt-client/), [Industrial 1](https://axis.mohome.net/Axis_ACAP_Tutorial_Industrial/01-modbus-server/)
3. Apps with a video frame loop (`while (running)`) have no `GMainLoop`. They call `g_main_context_iteration(NULL, FALSE)` after each frame, so settings callbacks and axevent still run. Don't block the loop longer than a frame. [CV 1](https://axis.mohome.net/Axis_ACAP_Tutorial_CV/01-frames/)
4. Ports below 1024 are not allowed (no root). Pick 1024 or higher, from a setting. If binding fails, log why and keep running. [Industrial 1](https://axis.mohome.net/Axis_ACAP_Tutorial_Industrial/01-modbus-server/)

## Settings (axparameter)

1. Open with `ax_parameter_new(APP_NAME, &error)`, read each value once at start with `ax_parameter_get()`, and register changes with `ax_parameter_register_callback()`. Values are strings: convert and `CLAMP` them, and `g_free` what `ax_parameter_get` returns.
2. Never call `ax_parameter_*` inside the callback: it deadlocks. The callback only logs and schedules the work with `g_timeout_add(300, apply_settings, app)`. Use an `apply_pending` flag (`g_atomic_int_compare_and_exchange`) so several changes apply once. [Foundations 2](https://axis.mohome.net/Axis_ACAP_Tutorials/02-parameters/)
3. In a frame loop, never call `ax_parameter_get()` per frame. Right after a settings page saves several values it can block about a minute and the app sees no frames. Keep the values in your own variables, updated by the callback. [CV 3](https://axis.mohome.net/Axis_ACAP_Tutorial_CV/03-detect/)

## Events (axevent)

1. Declare an event once at startup with `ax_event_handler_declare()`, then send it with `ax_event_handler_send_event()`. A declaration is what makes the event show in the device's rule editor, and it disappears when the app stops. [Foundations 3](https://axis.mohome.net/Axis_ACAP_Tutorials/03-events/)
2. Topics look like `tnsaxis:CameraApplicationPlatform / <appName> / <Event>`. Mark the fields: `ax_event_key_value_set_mark_as_data()` for what happened, `mark_as_source()` for which one (a door, a port). A camera rule can only use an event with exactly one data field: with more, AXIS OS refuses the rule. To send values too (a count, a color), declare a second event for them.
3. The last argument of declare says stateless: `FALSE` is stateful (rules check its state), `TRUE` is a pulse. Send a stateful event's current state shortly after start, or rules don't know it.
4. To subscribe, use `ax_event_handler_subscribe()`. The camera's digital input is the topic `tns1:Device/tnsaxis:IO/tnsaxis:Port`: its source `port` counts from 0 (the web page's Input 1 is port 0), and `state` is the data. Subscribe to all ports and pick yours in the callback. [IO 1](https://axis.mohome.net/Axis_ACAP_Tutorial_IO/01-read-input/)
5. Don't trust a header comment over the device. Test event behavior on the device. [Foundations 3](https://axis.mohome.net/Axis_ACAP_Tutorials/03-events/)

## Web pages and VAPIX

1. Serve a page and API through `reverseProxy`. The server listens only on `127.0.0.1` (for example with `GSocketService` and `g_inet_address_new_loopback()`), never on a network interface, so the device handles login, users and HTTPS. [Foundations 4](https://axis.mohome.net/Axis_ACAP_Tutorials/04-web-ui/)
2. Use relative URLs in the page (`fetch("api/status")`). `apiPath` in the manifest and the path in the page must match, and `target` must match the port in the code. Pick a port other apps don't use.
3. To call the device's own VAPIX API from inside the app, ask for a service account over D-Bus: `com.axis.HTTPConf1.VAPIXServiceAccounts1.GetCredentials`, listed in `resources.dbus.requiredMethods`, with no `user` field. Send the request with libcurl to `http://127.0.0.12/axis-cgi/...` and a short timeout (`CURLOPT_TIMEOUT_MS`). The account name may have letters, digits and dashes only, no underscore. [IO 2](https://axis.mohome.net/Axis_ACAP_Tutorial_IO/02-drive-output/)
4. Never put a password in code or a file. Passwords (for example for MQTT) are settings of type `password` that the person types in.

## Video, models and overlays

1. Get frames with VDO: `vdo_stream_new()`, `vdo_stream_get_buffer()`, and give every buffer back with `vdo_stream_buffer_unref()`, or the app stops after a few frames. Ask for NV12 and convert: RGB is not available everywhere. NV12 needs even width and height. [CV 1](https://axis.mohome.net/Axis_ACAP_Tutorial_CV/01-frames/)
2. Models run through larod. Pick the first device the device has from a list (the ARTPEC-8 or -9 DLPU first) and keep `cpu-tflite` as the fallback. The DLPUs only run 8-bit quantized models. [CV 2](https://axis.mohome.net/Axis_ACAP_Tutorial_CV/02-classify/)
3. A model must match the code's input size and output format. Download it in the Dockerfile and check its SHA-256.
4. The video's shape can differ from the frame you asked for (a 4:3 camera with 16:9 frames), so boxes come out shifted. Ask for frames of the same shape, and read the frame size the device really gave. [Overlays 4](https://axis.mohome.net/Axis_ACAP_Tutorial_Overlays/04-boxes/)
5. Axoverlay 2 (`axoverlay2.h`) needs AXIS OS 12.10 or newer and an ARTPEC-7, -8 or -9 chip. On AXIS OS 11, use the older `axoverlay.h` API, and never mix the two in one app. Overlays are per stream, and their size depends on the stream's resolution and rotation. Buffers are large (a 4K overlay is about 33 MB), so keep them small. [Overlays 1](https://axis.mohome.net/Axis_ACAP_Tutorial_Overlays/01-clock/)
6. `bbox.h` draws boxes and also works on CV25 and CV75. [Overlays 4](https://axis.mohome.net/Axis_ACAP_Tutorial_Overlays/04-boxes/)
7. A `cv::Mat` made from a VDO buffer is only valid until the buffer is given back: copy it to keep it. [OpenCV 1](https://axis.mohome.net/Axis_ACAP_Tutorial_OpenCV/01-opencv/)

## Third-party libraries

1. Build a library in the `Dockerfile` with a pinned version and a SHA-256 check, as a static library. The SDK has Paho's headers but not its library; OpenCV and open62541 are built from source the same way. [IoT 2](https://axis.mohome.net/Axis_ACAP_Tutorial_IoT/02-mqtt-client/), [OpenCV 1](https://axis.mohome.net/Axis_ACAP_Tutorial_OpenCV/01-opencv/)
2. Build only what you use (the OpenCV lessons build `core` and `imgproc`), because other modules are not there.
3. Append the library's license and notice to the package's `LICENSE` in the `Dockerfile`, after the app's own license.
4. C++ is allowed (`$CXX`, C++17 or C++20, no exceptions across C callbacks). Never pass a C++ `bool*` where an API wants a `gboolean*`.

## Logging and debugging

1. Log with `syslog()`. The device's system log keeps `LOG_INFO` and more important lines and leaves out `LOG_DEBUG`, even when `setlogmask()` lets the app send it. Log what you need to see at `LOG_INFO` or above. [Foundations 5](https://axis.mohome.net/Axis_ACAP_Tutorials/05-debugging/)
2. Read the app's lines from the system log: `systemlog.cgi` (`http://<device>/axis-cgi/admin/systemlog.cgi`). The kernel and systemd also log every crash and restart there. Identical lines in a burst are merged ("repeated N times"). Ask the person to paste the log.
3. A hung app makes a settings change slow, because the device waits for it. Restart the app.
4. Log every failure with its reason, and free what you allocate.

## AXIS OS versions

1. The lessons work on AXIS OS 11.11 up to 13, tested on 11.11, 12.11 and 13.0. [Foundations 0](https://axis.mohome.net/Axis_ACAP_Tutorials/00-setup/)
2. 11.11: Axoverlay 2 is not there (use the older API). VAPIX service accounts need AXIS OS 11.9 or newer.
3. 12.10 and newer: Axoverlay 2 and the SDK 12.10 image.
4. 13: every app must be signed, and unsigned apps install only when Developer Mode is on. New or reset devices accept only HTTPS (with a self-signed certificate) until someone turns HTTP on, so use `https://` and `curl -k` for them.
5. Before a device is upgraded to AXIS OS 13, remove unsigned apps or reinstall them with the Developer Mode vendorId, or the upgrade is rolled back.

## Test on a real device

1. Ask the person for the device's address and its AXIS OS version and chip (`aarch64` or `armv7hf`). Never ask them to paste a password into the chat: let them type it into their own tools or the device's web page.
2. Build, install, start, read the log. Install through the device's web page or VAPIX; the lessons use `control.cgi` to start and stop (`control.cgi?action=start&package=<appName>`). A package built without the person's vendorId can fail to install (see the manifest rules).
3. Never invent log lines or output. Ask the person to run the app and paste what it logs.
4. Test small steps, one feature at a time.

Learn the basics yourself: <https://axis.mohome.net/Axis_ACAP_Tutorials/>

This is a personal project, not an official Axis product.
