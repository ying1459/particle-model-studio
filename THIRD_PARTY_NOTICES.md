# Third-party notices

Particle Model Studio uses third-party open-source software, including Three.js, Electron, Vite, MediaPipe Tasks Vision, GaussianSplats3D, FFmpeg, Playwright, Lucide and their transitive dependencies. Those components remain subject to their respective licenses.

## Poly Haven — ground material scans

The nine original 2048² JPEG maps under `src/vendor/polyhaven` are the
diffuse, OpenGL normal and combined AO/roughness/metalness maps from:

- [Stony Dirt Path](https://polyhaven.com/a/stony_dirt_path) by eye-candy.xyz, nominal width 2.2 m.
- [Leafy Grass](https://polyhaven.com/a/leafy_grass) by Charlotte Baglioni, nominal width 2 m.
- [Mossy Rock](https://polyhaven.com/a/mossy_rock) by Rob Tuytel, nominal width 3 m.

The assets are distributed under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/);
see [Poly Haven's asset license](https://polyhaven.com/license). The paths
are `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{asset}/{asset}_{map}_2k.jpg`,
with `asset` = `stony_dirt_path`, `leafy_grass` or `mossy_rock` and `map` = `diff`, `nor_gl` or `arm`.
The renderer uses local copies and does not call Poly Haven at runtime.

## EZ-Tree — https://github.com/dgreenheck/ez-tree

Source: @dgreenheck/ez-tree 1.1.0 (commit 89083a033a354856acae05f8856bf37c6ebcfa9b).
Studio uses an adapted geometry subset, plus the original ash_color,
oak_color and pine_color PNG leaf maps from src/lib/assets/leaves (in
src/vendor/ez-tree, renamed ash.png, oak.png and pine.png). Its renderer,
example scenes, bark maps and preset library are not included.

MIT License

Copyright (c) 2024 Daniel Greenheck

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Character motion

The optional PMX secondary-motion worker uses the MMDPhysics module and the local ammo.js / Bullet WebAssembly distribution from the installed Three.js examples. The Emscripten factory is wrapped as an ES module during the build; the WASM payload is unchanged. No model, motion or soundtrack from a user's project ships in these components.

### Three.js — https://github.com/mrdoob/three.js

The MIT License

Copyright © 2010-2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

### ammo.js / Bullet — https://github.com/kripken/ammo.js and https://github.com/bulletphysics/bullet3

The bundled ammo.js header identifies this port of Bullet Physics to JavaScript as zlib licensed. Credit to the ammo.js authors and to Erwin Coumans and the Bullet contributors.

This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.

## NeDO learned optimizer

The optional cloth setting "NeDO 辅助 + XPBD" uses the Neural Deformable Optimizer by Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin and Anka He. Source and model: https://github.com/zhojyu/nedo at revision 8124a20d8c7964363c15894e8ec17691702f2ab3, checkpoint checkpoints/2026-12-05.pt. The upstream repository is licensed under Apache License 2.0; see src/modeling/neural/LICENSE-NeDO.txt (installed in resources/licenses/LICENSE-NeDO.txt).

Changes in Particle Model Studio: transposed FP32 numeric tensors (nedo-1205.bin), reimplementation of the learned graph update in JavaScript with a local CPU WebAssembly SIMD matrix kernel, damped spring incremental potential, acceptance by energy decrease and a separate XPBD contact solver. The package does not contain upstream example videos, garment or body datasets, the original CUDA simulator, or a Python checkpoint loader. Reproducible conversion and independent checks are under tools/neural. Upstream benchmarks and non-penetration claims do not apply to this implementation.

AssemblyScript compiles the project’s own SIMD matrix kernel and the motion solver’s contact projection, mesh constraints and skin-strain kernels to WebAssembly. The open source compiler is available at https://github.com/AssemblyScript/assemblyscript.

## Apple ml-sharp

The optional Full SHARP release contains Apple ml-sharp software and the Apple Machine Learning Research Model.

- The ml-sharp software is distributed under Apple's software license included in the Full package at `resources/tools/ml-sharp/source/LICENSE`.
- The model and checkpoint are distributed under the Apple Machine Learning Research Model License Agreement included at `resources/tools/ml-sharp/source/LICENSE_MODEL` and inside the installed Python package.
- Required attribution: **Apple Machine Learning Research Model is licensed under the Apple Machine Learning Research Model License Agreement.**
- The model license limits use, modification and redistribution to non-commercial scientific research and academic development. It excludes commercial exploitation, product development, and use in commercial products or services.

The MIT license in this repository applies only to the original Particle Model Studio source code and does not replace or override any third-party license.

## Google Spatial Media Metadata Injector

The Lite package includes Google's Spatial Media Metadata Injector as a manual compatibility utility for existing 360° videos. It comes from the `google/spatial-media` project and is distributed under the Apache License 2.0. The license text is included at `resources/tools/spatial-media/LICENSE-spatial-media.txt`.
