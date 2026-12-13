import wasm from './neural/matmul.wasm?url&inline';
import weights from './neural/nedo-1205.bin?url&inline';
import { registerNeural } from './neural-step.js';

// Vite inlines the two portable byte arrays; only decoded for a project that
// requests the learned optimizer. No fetch, network, Python or dynamic script.
registerNeural(wasm,weights);
