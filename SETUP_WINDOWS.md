# Setting Up the Engine on Your Windows PC

This guide is for a Windows 10/11 PC with an NVIDIA graphics card. It was written for a Ryzen 7 7800X3D and an RTX 3060 Ti. You don't need to know how to code. Follow the steps in order, and copy the commands exactly.

Set aside about an hour, mostly for downloads. If a step fails, copy the error text and send it to Claude.

> Note: the upstream author built this engine on Windows with these steps. Claude tested the new features on a Linux CPU build, not yet on Windows.

## 1. Install the tools (once)

1. **NVIDIA driver:** update it from the NVIDIA App or nvidia.com.
2. **Git for Windows:** https://git-scm.com/download/win (all default choices).
3. **Python 3.12:** https://www.python.org/downloads/. On the first installer screen, tick **"Add python.exe to PATH"**.
4. **Visual Studio 2022 Build Tools:** https://visualstudio.microsoft.com/visual-cpp-build-tools/. In the installer, tick **"Desktop development with C++"**.
5. **CUDA Toolkit 13:** https://developer.nvidia.com/cuda-downloads (Windows, x86_64, exe local).
6. Open **Command Prompt** (press Start, type `cmd`) and run:
   ```
   python -m pip install --user meson ninja
   ```

## 2. Get the engine's code

Pick a folder with **no spaces** in its path, for example `C:\chess`. In Command Prompt:
```
mkdir C:\chess
cd C:\chess
git clone https://github.com/YOUR-GITHUB-NAME/human-chess-engine
cd human-chess-engine
```
Replace `YOUR-GITHUB-NAME` with your GitHub user name. If Git asks you to sign in, sign in with your GitHub account.

## 3. ONNX Runtime (runs Maia-3 on your graphics card)

1. Download `onnxruntime-win-x64-gpu_cuda13-1.31.0.zip` from https://github.com/microsoft/onnxruntime/releases/tag/v1.31.0 (under "Assets").
2. Create the folder `C:\chess\human-chess-engine\lc0`, and unzip the file into it. Check that this folder now exists:
   `C:\chess\human-chess-engine\lc0\onnxruntime-win-x64-gpu_cuda13-1.31.0\include`

## 4. Python packages: cuDNN and the Maia-3 exporter

In Command Prompt, inside `C:\chess\human-chess-engine`:
```
python -m venv .venv
.venv\Scripts\pip install nvidia-cudnn-cu13 torch onnx onnxruntime huggingface-hub
.venv\Scripts\pip install git+https://github.com/CSSLab/maia3
```

## 5. Build the engine

```
build_lc0.bat
```
This takes 10 to 20 minutes. At the end it prints `Lc0 built: ...\lc0-src\build\lc0.exe`.

## 6. Networks and Stockfish

1. **Maia-3 (the human model):**
   ```
   mkdir lc0\nets
   .venv\Scripts\python tools\export_maia3.py maia3-23m lc0\nets\maia3-23m-fp16.onnx --fp16
   ```
   This downloads Maia-3 and converts it. It prints `Wrote lc0\nets\maia3-23m-fp16.onnx`.
2. **Lc0's main network:** download a network from https://lczero.org/play/networks/bestnets/, for example a BT4 network. Alternatively, the `.pb.gz` file that comes inside the Lc0 v0.32.1 Windows download works. Save it in `lc0\nets\`.
3. **Stockfish:** download Stockfish for Windows (AVX2 version) from https://stockfishchess.org/download/. Save `stockfish.exe` as `C:\chess\human-chess-engine\lc0\stockfish.exe`.

## 7. Settings file

Create a text file `C:\chess\human-chess-engine\lc0-src\build\lc0.config` (Notepad works; choose "All files" when saving). Put in it:
```
--weights=C:\chess\human-chess-engine\lc0\nets\YOUR-MAIN-NETWORK.pb.gz
--opponent-model-weights=C:\chess\human-chess-engine\lc0\nets\maia3-23m-fp16.onnx
--opponent-stockfish-path=C:\chess\human-chess-engine\lc0\stockfish.exe
--opponent-model-rating=2100
--opponent-model-own-rating=2100
--style=Practical
--opponent-deep-tactics-threads=6
```
Replace `YOUR-MAIN-NETWORK.pb.gz` with the network file's name. Ratings are **Lichess** ratings, which Maia uses. As a rough guide, FIDE 1800 to 2400 is about Lichess 2000 to 2500.

## 8. Use it in a chess GUI

Start with **Nibbler** (https://github.com/rooklift/nibbler/releases). It shows the engine's per-move statistics, which is where tuning happens. En Croissant (https://encroissant.org) also works, but it hides the engine's extra information lines. In the GUI, add an engine and choose `C:\chess\human-chess-engine\lc0-src\build\lc0.exe`.

The settings you will change most, in the engine's options:

| Option | What it does |
|---|---|
| **Style** | Trap, Practical, Coach, Sound or Custom (see HUMAN_CENTERED.md) |
| **OpponentModelRating** | the opponent's strength (Lichess rating) |
| **OpponentModelOwnRating** | your strength (Lichess rating) |
| **SoundnessMaxLoss** | with Style = Custom: the most centipawns it may give up against Stockfish's best move |
| **PlayerEase** | with Style = Custom: 0 = assume you play perfectly, 1 = assume you play like Maia at your rating |

The engine's scores are **expected results against the modeled human**, not Stockfish evaluations, so they look higher than usual. At the start of each search, a line `Soundness floor: ...` shows which moves Stockfish ruled out.
