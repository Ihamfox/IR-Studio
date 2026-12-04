# IR Studio

**Capture, visualize, save, and replay infrared remote signals with an ESP32 and a web dashboard.**

IR Studio connects an ESP32 to a computer over USB. The ESP32 receives signals from an infrared remote, sends their timing data to the browser, and reproduces saved commands through an infrared transmitter.

Developed as an academic signal processing project, IR Studio brings together embedded programming, signal acquisition, waveform visualization, and browser-to-hardware communication.

>
> **Version 1.1:** See [UPDATE-1.1.txt](UPDATE-1.1.txt) for the capture changes, hexadecimal code display, and upgrade instructions. The validation history below distinguishes the original release from subsequent updates.

<img width="1892" height="912" alt="Screenshot 2026-12-04 121323" src="https://github.com/user-attachments/assets/b04c6a9c-decb-4400-bce3-b65287bd0bd6" />
<img width="1903" height="912" alt="Screenshot 2026-12-04 121534" src="https://github.com/user-attachments/assets/355bd740-10cd-4a53-906d-90e1bd8df94d" />


## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Repository structure](#repository-structure)
- [Firmware installation](#firmware-installation)
- [Running the dashboard](#running-the-dashboard)
- [Using IR Studio](#using-ir-studio)
- [Understanding captured signals](#understanding-captured-signals)
- [Air-conditioner remotes](#air-conditioner-remotes)
- [Troubleshooting](#troubleshooting)
- [Limits and compatibility](#limits-and-compatibility)
- [Validation history](#validation-history)
- [Technical references](#technical-references)

## Features

- **Capture infrared signals** from remote controls using an ESP32 and an IR receiver.
- **Visualize pulse timings** with waveform inspection, zoom, and CSV export.
- **Inspect capture information**, including duration, interval count, identified protocol, and configured transmission carrier.
- **View decoded hexadecimal information** when available in version 1.1.
- **Save and organize commands** by name and device.
- **Replay saved signals** through an IR transmitter connected to the ESP32.
- **Adjust transmission settings**, including carrier frequency, total emissions, and the gap between emissions.
- **Export and import command libraries** as JSON files.
- **Explore the interface in demonstration mode** without connecting hardware.
- **Run locally or on static hosting**, without an application backend, user account, database, or API key.

Demonstration signals are illustrative examples. They are not a universal remote-code database.

## Requirements

### Hardware

- A compatible ESP32 development board.
- An infrared receiver compatible with the remote being tested.
- An infrared transmitter circuit with suitable resistors and driver components.
- A USB cable that supports data transfer.
- An infrared remote and the appliance to test.

### Software

- Arduino IDE or PlatformIO to build and upload the firmware.
- A desktop browser supporting the Web Serial API, such as Chrome.
- Python 3 if running the included local server.

The dashboard itself requires no frontend dependency installation or build step.

### Default configuration

| Setting | Value |
| --- | --- |
| IR receiver pin | GPIO 16 |
| IR transmitter control pin | GPIO 17 |
| USB serial baud rate | 115200 |
| Reference board | Classic ESP32 / ESP32 Dev Module |
| PlatformIO board ID | `esp32dev` |

The provided configuration targets a classic ESP32, such as an ESP32-WROOM development board. ESP32-C3, ESP32-S3, and boards that reserve particular pins for PSRAM may require changes to the board configuration or pin assignments.

## Quick start

1. **Upload the supplied firmware.** Open `firmware/IRStudio/IRStudio.ino` and upload it to the ESP32. Keep every file in the sketch folder together.
2. **Close other serial applications.** Close Arduino Serial Monitor, Serial Plotter, and any other application or browser tab using the board's serial port.
3. **Start the dashboard locally.** From the project directory, run:

   ```sh
   python start-local.py
   ```

   On Windows, you can use:

   ```powershell
   py start-local.py
   ```

4. Open **http://localhost:8000** in a supported desktop browser.
5. Click **Connecter l’ESP32** to connect, then select the board's serial port.
6. Start a capture, wait until the dashboard indicates that it is listening, and briefly press a button on the remote while pointing it at the receiver.
7. Name and save the captured command.
8. Point the IR transmitter at the appliance and send the saved command.

> The dashboard requires the supplied firmware, which exchanges structured JSON messages containing complete signal data. The original prototype controlled with the letters `R` and `S` is not compatible with this dashboard.

You can also explore the interface in demonstration mode before connecting the ESP32.

## Repository structure

| Path | Purpose |
| --- | --- |
| `site/` | Static dashboard files. No frontend build is required. |
| `firmware/IRStudio/` | Arduino sketch, C++ implementation, and header files. |
| `firmware/platformio.ini` | Alternative firmware build configuration for PlatformIO. |
| `start-local.py` | Local Python server with no additional Python dependencies. |
| `UPDATE-1.1.txt` | Version 1.1 changes and upgrade instructions. |
| `docs/FIRMWARE.md` | Detailed firmware installation and implementation guide. |
| `docs/PROTOCOL.md` | Browser-to-ESP32 communication protocol. |
| `docs/TESTS.md` | Software verification history and hardware test procedure. |
| `tests/` | JavaScript tests and portable C++ firmware timing tests. |

## Firmware installation

### Arduino IDE

Use the following reference versions:

| Component | Version |
| --- | --- |
| **esp32 by Espressif Systems** board package | `2.0.17` |
| **IRremoteESP8266** library | `2.8.6` |
| **ArduinoJson** library | `6.21.5` |

1. Install the ESP32 board package using Arduino IDE's Boards Manager.

   If necessary, add the official board package URL in the IDE preferences:

   ```text
   https://espressif.github.io/arduino-esp32/package_esp32_index.json
   ```

2. Select the reference board-package version listed above. Major ESP32 core updates can change timer APIs used by infrared libraries.

3. Install **IRremoteESP8266** and **ArduinoJson** through the Library Manager, selecting the versions above.

4. Open:

   ```text
   firmware/IRStudio/IRStudio.ino
   ```

5. Keep **all files in the `IRStudio` folder together**. These include `IRStudio.cpp`, `IRStudio.h`, `SignalCodec.h`, and `CaptureAnalysis.h` when included by the version 1.1 update. The `.ino` file alone is not the complete firmware.

6. Select the appropriate board and USB port, then upload the sketch.

7. Close Serial Monitor and Serial Plotter before connecting from the browser.

### Pin assignments and wiring

The default receiver and transmitter pins are defined by `kRxPin` and `kTxPin` in `IRStudio.cpp`.

Use a compatible IR receiver and transmitter circuit with a common ground. Check the receiver supply voltage, signal voltage, and LED driver requirements for the components in your setup.

The firmware does not replace the resistors, transistor, or other driver components required by the hardware.

### PlatformIO

Open the `firmware/` directory in PlatformIO, or run the following commands from that directory:

```sh
pio run
pio run --target upload
```

The supplied configuration pins:

- Platform: `espressif32@6.9.0`
- Board: `esp32dev`

PlatformIO downloads the required dependencies during the first build. Adjust the board configuration if your hardware differs from the reference setup.

## Running the dashboard

### Locally

From the project directory:

```sh
python start-local.py
```

On Windows:

```powershell
py start-local.py
```

Open:

```text
http://localhost:8000
```

Keep the terminal open while using the dashboard. Stop the server with **Ctrl+C**.

The server listens only on the local computer and serves the `site/` directory relative to the script's location.

If port `8000` is already in use:

```sh
python start-local.py --port 8080
```

Then open:

```text
http://localhost:8080
```

> Use the local server instead of opening `index.html` directly. JavaScript modules and browser access to hardware should be used from a properly served page.

Use the same browser profile and site address to access the same saved command library. Changing the port also changes the site's origin.

### Static hosting

Upload the **contents of `site/`** to a static hosting service while preserving its subdirectories.

- `index.html` must be at the root of the directory being served.
- The public website must use **HTTPS**.
- The dashboard can also be served from a subdirectory.
- No application backend, database, account system, or API key is required.
- The ESP32 still connects to the user's computer over USB.

Keep the files under `site/downloads/` if you want the dashboard's firmware download link to remain available.

Open the dashboard in a normal browser tab. Embedded previews or iframes may prevent hardware access.

If the host applies a permissions policy, it must allow serial access for the site:

```http
Permissions-Policy: serial=(self)
```

The browser asks the user to select and authorize a serial port. Hosting the dashboard does not automatically grant a remote server access to the ESP32.

## Using IR Studio

### Capture a command

1. Connect the ESP32.
2. Open **Recevoir** — Receive.
3. Select the appropriate capture settings.
4. Start the capture and wait until the dashboard indicates that it is listening.
5. Point the remote at the receiver and briefly press the desired button.
6. Inspect the waveform and capture information.
7. Give the command a descriptive name, such as **Living room TV — Volume up**.
8. Save it to the command library.

A shorter end-of-frame gap suits many TV remotes. A longer gap may be useful for air-conditioner messages containing several parts.

An unsuitable gap can split a message or combine repeated transmissions. Use the capture type appropriate for the remote and follow the version-specific guidance in `UPDATE-1.1.txt`.

Captures can be cancelled and stop automatically after the selected timeout. An overflowing capture is reported as an error rather than silently saved as a truncated signal.

### Send a command

1. Select a hardware command from the library.
2. Check the configured carrier frequency, total emissions, and gap between emissions.
3. Point the IR transmitter at the appliance.
4. Open **Émettre** — Send, and start the transmission.

**A successful transmission status means that the ESP32 finished emitting the signal.** The system does not receive an acknowledgement from the TV or air conditioner. Check the appliance to confirm the intended action.

The emission count is the **total number of times the saved sequence is sent**:

| Emission count | Behavior |
| --- | --- |
| `1` | Send the sequence once |
| `2` | Send the sequence twice |
| `3` | Send the sequence three times |

Some protocols use special repeat frames or alternating toggle bits. Replaying a raw sequence does not automatically implement every protocol's repeat behavior.

### Manage and back up commands

Commands are stored in the browser for the current site's origin. You can name them, associate them with devices, search for them, edit them, and delete them.

Use:

- **Exporter** — Export a JSON backup.
- **Importer** — Import a JSON library.

Export and import are also how you move commands between computers, browser profiles, or site addresses.

The importer validates the file format and signal limits before updating the library. Invalid data is rejected rather than intentionally applied as a partial import.

Export your commands before:

- Switching computers or browser profiles.
- Moving from localhost to a hosted website.
- Changing the site's domain or port.
- Clearing browser site data.
- Closing a private browsing session that may discard its data.

The demonstration library and hardware command library are separate.

## Understanding captured signals

### Waveform and timing data

The waveform shows the **demodulated infrared envelope**: periods of detected infrared activity alternating with spaces.

The horizontal axis represents time. You can inspect individual intervals, zoom into the waveform, and export the timing data as CSV.

### Carrier frequency

The displayed carrier frequency is a **transmission setting**.

A TSOP-style demodulating receiver does not directly measure the original carrier oscillations. A displayed value of `38 kHz` means that transmission is configured for 38 kHz; it does not mean that the dashboard measured the remote's carrier at that frequency.

### Protocol and hexadecimal code

When decoding succeeds, IR Studio can display information about the recognized protocol. Version 1.1 adds the hexadecimal code field alongside the capture statistics.

Decoded hexadecimal information is shown when available. A capture marked `UNKNOWN` does not necessarily have a meaningful decoded command value.

The raw timing sequence remains the basis for replay. A hexadecimal value by itself is not a universal representation of every infrared command.

An unidentified capture may still be usable if it contains a complete signal and the transmitter reproduces it with compatible timing and carrier settings.

## Air-conditioner remotes

Many air-conditioner remotes transmit a **complete operating state**, including:

- Power state.
- Temperature.
- Operating mode.
- Fan setting.

A captured signal may therefore represent:

```text
Air conditioner — Cooling, 24 °C, automatic fan
```

rather than an abstract action such as:

```text
Temperature up
```

Name these commands as presets.

Replaying a captured signal cannot generate a different operating state without knowledge of the corresponding protocol.

A longer end-of-frame gap can help retain multiple parts of an AC message, but it can also combine repeated transmissions. Test the capture settings with the intended remote.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| Serial access is unavailable | Use a desktop browser supporting Web Serial, on HTTPS or localhost. Open the dashboard in a normal tab. |
| No serial port appears | Check the USB data cable, board power, operating-system device detection, and the board's USB driver if required. |
| Port busy or connection refused | Close Arduino Serial Monitor, Serial Plotter, PlatformIO's serial monitor, and other connected browser tabs. |
| The port opens, but the board is not recognized | Upload the supplied JSON firmware rather than the original `R` / `S` prototype. Check the dashboard's connection messages. |
| The board resets when connecting | Some boards reset when the serial port opens. Allow initialization and synchronization to finish. |
| No signal is received | Check the receiver pin, power, ground, orientation, distance, and carrier compatibility. Press the remote button after listening begins. |
| Captures have unexpected lengths | Release the remote button, wait for listening to begin, and review the capture type and end-of-frame gap. Repeated transmissions or incomplete captures can change the recorded length. |
| The protocol is unidentified | Check capture completeness and settings. Some protocols are unsupported, and a valid raw capture may still be usable. |
| A capture overflows or is too long | Avoid holding the button. Review the end-of-frame gap. Some signals exceed the project's capture limits. |
| Transmission completes, but the appliance does not react | Check transmitter orientation, range, wiring, carrier frequency, capture completeness, emission count, and protocol-specific behavior. |
| The air conditioner changes several settings | The captured command may represent a complete operating state. Save it as a preset. |
| Commands are missing on another computer | Import the JSON backup. Storage is local to each browser profile and site origin. |
| Import or saving is rejected | Check the file format, signal limits, and available browser storage. Export existing commands before clearing site data. |

## Limits and compatibility

| Item | Limit |
| --- | --- |
| Intervals per signal | 3–2048 |
| Duration of one interval | 1–130,000 µs |
| Total duration of one sequence | Up to 2 seconds |
| Configurable transmission carrier | 30–60 kHz |
| Saved commands | Up to 200 |
| JSON import file size | Up to 5 MiB |

Additional considerations:

- IR Studio operates with **infrared** signals. It does not convert Bluetooth or radio-frequency remote commands into IR.
- The ESP32 handles precise pulse timing. The browser exchanges data and presents the results.
- The configurable carrier range does not guarantee that a particular receiver or transmitter works equally well across that entire range.
- Raw replay supports many practical cases, but compatibility is not guaranteed for every appliance or protocol.
- Software verification and testing with physical hardware are separate activities.

See [docs/TESTS.md](docs/TESTS.md) for the documented checks and hardware test procedure.

## Validation history

The **initial release** was documented as having completed the following checks:

- Successful firmware compilation for `esp32dev` with the reference dependency versions.
- **22 automated JavaScript tests**, including simulated serial transport.
- Desktop browser checks in demonstration mode covering capture, saving, cancellation, simulated transmission, waveform inspection, search, command management, JSON export, and JSON import.
- Layout and capture-dialog inspection at a mobile viewport width.

These results describe the original release. They should not be interpreted as a complete validation of the version 1.1 update.

Physical capture and replay must be verified with the intended ESP32 board, receiver, transmitter, remote, and appliance.

Consult [docs/TESTS.md](docs/TESTS.md) and [UPDATE-1.1.txt](UPDATE-1.1.txt) for the applicable verification notes and update instructions.

## Technical references

- [Web Serial API — MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API)
- [Read from and write to a serial port — Chrome for Developers](https://developer.chrome.com/docs/capabilities/serial/)
- [Secure contexts — MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)
- [IRremoteESP8266 — official repository](https://github.com/crankyoldgit/IRremoteESP8266)
- [IRremoteESP8266 FAQ, including air-conditioner guidance](https://github.com/crankyoldgit/IRremoteESP8266/wiki/Frequently-Asked-Questions)
- [IRrecvDumpV2 — official capture example for version 2.8.6](https://github.com/crankyoldgit/IRremoteESP8266/blob/v2.8.6/examples/IRrecvDumpV2/IRrecvDumpV2.ino)
- [TSOP382 / TSOP384 infrared receivers — Vishay datasheet](https://www.vishay.com/docs/82491/tsop382.pdf)

---

Demonstration examples explain the interface. Commands intended for real hardware should be captured and verified with the devices being used.
