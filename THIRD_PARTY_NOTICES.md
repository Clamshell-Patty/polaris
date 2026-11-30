# Third-party notices

Polaris is licensed under GPL-3.0-only (see [LICENSE](LICENSE)). It includes or builds on the components below, which keep their own licences.

| Component | Where | Licence | Notes |
|---|---|---|---|
| Asuna Cognition Core | built from an upstream checkout recorded in `platform/asuna/recipe.json`; patch in `platform/asuna/native-dsh.patch` | GPL-3.0-only | Licence text in [platform/asuna/LICENSE](platform/asuna/LICENSE). Asuna itself is not included; the patch is. |
| 2D-3D Knowledge Graph Package, by Hung Ngo (`hungnv26/2d-3d-knowledge-graph`, commit `e5aa23f4b81501a5bbfbc1b236ffe8f535293630`) | `desktop/ui/memory-sea/upstream/` | MIT | Unmodified upstream build output; hashes in `desktop/ui/memory-sea/upstream-manifest.json`. Licence and notice in that folder. Source: the upstream repository at that commit. |
| three.js, by the three.js authors | bundled in `desktop/ui/memory-sea/upstream/dist/standalone/` | MIT | Copyright (c) 2010-2026 three.js authors |
| 3d-force-graph, three-forcegraph, three-render-objects, d3-force-3d, kapsule, by Vasco Asturiano and others | bundled, as above | MIT or ISC | Copyright (c) 2017 Vasco Asturiano |
| d3-force and other d3 modules, by Mike Bostock | bundled, as above | ISC | Copyright 2010-2021 Mike Bostock |
| ngraph.graph, ngraph.forcelayout and related ngraph modules, by Andrei Kashcha | bundled, as above | BSD-3-Clause | Copyright (c) Andrei Kashcha |
| tween.js | bundled, as above | MIT | Copyright (c) tween.js authors |
| polished | bundled, as above | MIT | Copyright (c) polished authors |
| float-tooltip, kapsule and other helpers by Vasco Asturiano | bundled, as above | MIT | Copyright (c) Vasco Asturiano |
| three.js example controls and post-processing (OrbitControls, TrackballControls, EffectComposer) | bundled, as above | MIT | Copyright (c) 2010-2026 three.js authors |
| webaudio-pianoroll, by g200kg (`g200kg/webaudio-pianoroll`, commit `523bc10e4b7e5d0a70b20caaeff5c14e4864c9de`) | `control/vendor/webaudio-pianoroll/` | Apache-2.0 | Unmodified. Licence in that folder. |
| Microsoft WebView2 SDK | not included; downloaded to `desktop/vendor/` for building | Microsoft licence | See the NuGet package |

DeepSeek Harness (DSH), MongoDB, Docker, Caddy, Tailscale, LM Studio, SnowLuma and the model and embedding servers are separate software that Polaris connects to. They are not included and keep their own licences.

`connectors/qq/onebot.mjs` loads modules from an installed copy of `dsh-onebot-qq` (BSD-3-Clause, Copyright (c) 2026, dsh-external contributors) at run time. `dsh-onebot-qq` itself is not included.

## BSD 3-Clause License

Applies to the components marked BSD-3-Clause above, with the copyright lines shown.

```
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## MIT License

Applies to the components marked MIT above, with the copyright lines shown.

```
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
```

## ISC License

Applies to the components marked ISC above, with the copyright lines shown.

```
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
