# LUFS-JS Audio Analyzer

A web app for measuring audio loudness (LUFS) in your browser. Drop in an audio file or use your microphone for real-time analysis.

## 🔒 100% Private & Secure

**Your audio never leaves your computer.** All processing happens locally in your browser using the Web Audio API. No files are uploaded to any server - perfect for professional audio work where confidentiality matters.

## What it does

- **File analysis**: Upload any audio file and get accurate LUFS measurements
- **Live monitoring**: Real-time LUFS measurement from your microphone  
- **Industry standard**: Follows ITU-R BS.1770 specification for proper loudness measurement
- **Target comparison**: Set your target LUFS and get volume adjustment recommendations

Perfect for checking if your music hits streaming platform targets like -14 LUFS (Spotify) or -23 LUFS (broadcast).

## Accuracy Note

LUFS measurements may vary ±0.1-1.0 LUFS between different tools due to implementation differences in filters, rounding, and processing. This is normal and within professional tolerances. For critical mastering work, always cross-reference with your preferred professional tools.

## Quick start

```bash
git clone https://github.com/simfon/lufs-js.git
cd lufs-js
npm install
npm run dev
```

Open http://localhost:5173 and you're ready to analyze audio.

## LUFS targets by platform

- **Spotify, YouTube**: -14 LUFS
- **Apple Music**: -16 LUFS  
- **Broadcast TV**: -23 LUFS
- **Podcasts**: -16 to -20 LUFS

## Tech stack

Built with React, TypeScript, and the Web Audio API. The LUFS calculation engine implements proper K-weighting filters and gating algorithms.

## License

MIT License - do whatever you want with it.

## Author

Made by Simone Fontana (sim.fontana@gmail.com)

