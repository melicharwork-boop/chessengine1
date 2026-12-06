# Setting Up the Engine on Your Windows PC

This guide is for a Windows 10 or 11 PC with an NVIDIA graphics card (RTX 20xx or newer). It was written for a Ryzen 7 7800X3D and an RTX 3060 Ti. You don't need to install any programming tools: GitHub builds the engine, and a small manager program downloads and sets up everything else.

If a step fails, copy the red error text and send it to Claude.

## 1. Update the NVIDIA driver (once)

The engine needs NVIDIA driver **580 or newer**. Update it with the **NVIDIA App**, or from https://www.nvidia.com/Download/index.aspx, then restart the PC. That is the only thing you install yourself.

## 2. Run the engine manager

1. Open the latest release: https://github.com/melicharwork-boop/chessengine1/releases/latest
2. Under **Assets**, download **`Install-or-Update-Engine.bat`**.
3. Double-click it. If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**. (It shows this for any downloaded script that isn't signed.)
4. A menu opens. Press **1** (Install or update everything).

The first install downloads about 2 GB, so it can take a while. It puts everything in `C:\chess\engine`:

| Folder | What is in it |
|---|---|
| `engine\` | `lc0.exe` (the engine), the NVIDIA CUDA and cuDNN files it needs, and `lc0.config` (its settings) |
| `nets\` | Maia-3 (the human move model, `maia3-23m-fp16.onnx`) and the Lc0 main network (BT4) |
| `stockfish\` | the latest Stockfish, which the engine uses for its soundness check |
| `gui\` | the **Human Chess GUI** (Nibbler with the engine's explanations) |
| `nibbler\` | the Nibbler chess GUI |

It also puts shortcuts on your desktop: **Human Chess GUI**, **Nibbler** and **Chess engine manager**. The Human Chess GUI is also in the Start menu. The manager shortcut opens the same menu again. You can delete the downloaded `.bat` file afterwards.

To install somewhere else, drag a folder onto the `.bat` file, or run `Install-or-Update-Engine.bat D:\chess\engine` in Command Prompt.

## 3. The manager's menu

| Key | What it does |
|---|---|
| **1** Install or update everything | Downloads only what has a newer version: the engine (each time GitHub builds a new one), the NVIDIA files, Maia-3, the recommended Lc0 network, Stockfish and Nibbler. Your settings stay as they are. Close your chess GUI first. |
| **2** Change the engine's settings | Style, the two ratings, soundness, player ease, which networks the engine uses, and Stockfish threads. **9** opens the settings file in Notepad for every other option; **R** resets to the defaults. |
| **3** Download more networks | Other Maia-3 sizes (5M is faster, 79M is slightly more accurate and 2.4 times slower) and other Lc0 networks, from the strongest (BT4) to the fastest (T1 256x10). After a download it asks whether the engine should use it. **D** deletes one you no longer need. |
| **4** Show what is installed | Versions, networks and which ones are in use, and whether a newer engine build exists. |
| **5** Install or update the Human Chess GUI only | Downloads the newest Human Chess GUI and adds its desktop and Start menu shortcuts. Menu 1 does this too. |

**Downloading the NVIDIA runtime yourself.** It is the one big file (about 1.2 GB). When the manager gets to it, press **M** instead of **D**: it shows the link (and copies it to the clipboard) so you can use a download manager. Save `cuda-runtime-windows-x64.zip`, without renaming it, in your Downloads folder or in `C:\chess\engine\downloads`, and press a key. The manager checks the file and installs it. Interrupted downloads in the manager itself also resume where they stopped.

The manager downloads its own newest version each time you open it, so new menu features arrive automatically.

The default settings are: style **Practical**, both ratings **2100**, Maia-3 23M, and Stockfish threads from your CPU's size. Ratings are **Lichess** ratings, which Maia uses. As a rough guide, FIDE 1800 to 2400 is about Lichess 2000 to 2500.

## 4. Use it in a chess GUI

Start with the **Human Chess GUI** (desktop or Start menu). It finds the engine by itself and starts analysing at once. The **Human view** panel on the right shows several things:
- the engine's pick next to Stockfish's best move and the Lc0 network's favourite;
- which goal decided the move (Trap, Ease, ...) and the numbers behind it;
- a table with each move's Stockfish evaluation, the Maia chances for you and for your opponent, and the ease score.

The **Engine settings** button there changes the style, ratings and soundness floor. Load games with **File → Open PGN** or paste a FEN into the box under the board. See [gui/README.md](gui/README.md) for what each column means.

**Nibbler** also works. The first time, choose **Engine → Choose engine...** and select `C:\chess\engine\engine\lc0.exe`. En Croissant (https://encroissant.org) also works, but it hides the engine's extra information lines.

The settings you will change most, in the manager (menu 2) or in the GUI's engine options:

| Option | What it does |
|---|---|
| **Style** | Trap, Practical, Coach, Sound or Custom (see HUMAN_CENTERED.md) |
| **OpponentModelRating** | the opponent's strength (Lichess rating) |
| **OpponentModelOwnRating** | your strength (Lichess rating) |
| **SoundnessMaxLoss** | with Style = Custom: the most centipawns it may give up against Stockfish's best move |
| **PlayerEase** | with Style = Custom: 0 = assume you play perfectly, 1 = assume you play like Maia at your rating |

Options set in the GUI override `lc0.config` while the GUI runs. The engine's scores are **expected results against the modeled human**, not Stockfish evaluations, so they look higher than usual. At the start of each search, a line `Soundness floor: ...` shows which moves Stockfish ruled out.

## How the engine gets built

Every change to the `main` branch makes GitHub build a new engine (the "Windows engine" workflow in `.github/workflows/windows-release.yml`) and publish it as a release named `build-N`, with:
- `lc0-human-windows-x64.zip`: `lc0.exe`, built with CUDA 13 and ONNX Runtime, with the ONNX Runtime and Visual C++ DLLs;
- `cuda-runtime-windows-x64.zip`: NVIDIA's CUDA and cuDNN DLLs;
- `maia3-5m-fp16.onnx`, `maia3-23m-fp16.onnx`, `maia3-79m-fp16.onnx`: the Maia-3 models, converted from the latest Maia-3 code (`tools/export_maia3.py`);
- `manifest.json`: version labels and checksums the manager compares;
- `setup-engine.ps1` and `Install-or-Update-Engine.bat`: the manager.

The list of Lc0 networks the manager offers is in `windows/downloads.json`. Only the newest three builds are kept.

### Building it yourself (optional, for developers)

`build_lc0.bat` still builds the engine on your own PC. It needs Visual Studio 2022 Build Tools ("Desktop development with C++"), the CUDA Toolkit 13, Python with `pip install meson ninja`, and ONNX Runtime 1.31 (GPU, CUDA 13) unpacked at `lc0\onnxruntime-win-x64-gpu_cuda13-1.31.0`. See the comments at the top of `build_lc0.bat`.
