# Third-party notices

Particle Model Studio uses third-party open-source software, including Three.js, Electron, Vite, MediaPipe Tasks Vision, GaussianSplats3D, FFmpeg, Playwright, Lucide and their transitive dependencies. Those components remain subject to their respective licenses.

## NeDO learned optimizer

The optional cloth setting "NeDO 辅助 + XPBD" uses the Neural Deformable Optimizer by Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin and Anka He. Source and model: https://github.com/zhojyu/nedo at revision 8124a20d8c7964363c15894e8ec17691702f2ab3, checkpoint checkpoints/2026-12-05.pt. The upstream repository is licensed under Apache License 2.0; see src/modeling/neural/LICENSE-NeDO.txt (installed in resources/licenses/LICENSE-NeDO.txt).

Changes in Particle Model Studio: transposed FP32 numeric tensors (nedo-1205.bin), reimplementation of the learned graph update in JavaScript with a local CPU WebAssembly SIMD matrix kernel, damped spring incremental potential, acceptance by energy decrease and a separate XPBD contact solver. The package does not contain upstream example videos, garment or body datasets, the original CUDA simulator, or a Python checkpoint loader. Reproducible conversion and independent checks are under tools/neural. Upstream benchmarks and non-penetration claims do not apply to this implementation.

AssemblyScript is used only to compile the project's own small SIMD kernel. The open source compiler is available at https://github.com/AssemblyScript/assemblyscript.

## Apple ml-sharp

The optional Full SHARP release contains Apple ml-sharp software and the Apple Machine Learning Research Model.

- The ml-sharp software is distributed under Apple's software license included in the Full package at `resources/tools/ml-sharp/source/LICENSE`.
- The model and checkpoint are distributed under the Apple Machine Learning Research Model License Agreement included at `resources/tools/ml-sharp/source/LICENSE_MODEL` and inside the installed Python package.
- Required attribution: **Apple Machine Learning Research Model is licensed under the Apple Machine Learning Research Model License Agreement.**
- The model license limits use, modification and redistribution to non-commercial scientific research and academic development. It excludes commercial exploitation, product development, and use in commercial products or services.

The MIT license in this repository applies only to the original Particle Model Studio source code and does not replace or override any third-party license.

## Google Spatial Media Metadata Injector

The Lite package includes Google's Spatial Media Metadata Injector as a manual compatibility utility for existing 360° videos. It comes from the `google/spatial-media` project and is distributed under the Apache License 2.0. The license text is included at `resources/tools/spatial-media/LICENSE-spatial-media.txt`.
