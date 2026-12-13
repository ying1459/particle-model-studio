"""Independent CPU reference for port conformance; no upstream Python is run.
Input is the checksum-verified public checkpoint used by convert.py. Emits the
first three iterations on a 6-node graph for scripts/dynamics-test.js.
"""
import hashlib
import json
import math
from pathlib import Path
import sys
import torch
import torch.nn.functional as f

path = Path(sys.argv[1])
assert hashlib.sha256(path.read_bytes()).hexdigest() == "2be06733c735120e89ad008b1a79e216290a3026db9b83d5cb6389e06b3c498f"
state = torch.load(path, weights_only=True, map_location="cpu")["network"]
torch.set_num_threads(1)


def layer(x, name):
    w = state[name + ".weight"]
    b = state[name + ".bias"]
    if w.ndim == 1:
        return f.layer_norm(x, (96,), w, b)
    return f.linear(x, w, b)


def mlp(x, name, activation=f.silu):
    return layer(activation(layer(x, name + ".0")), name + ".2")


n = 6
old = last = torch.zeros(n, 3)
log_scale = torch.full((3,), math.log(1e-4))
results = []
for iteration in range(3):
    g = torch.tensor([math.sin(i * 7 + iteration) * .07 for i in range(n * 3)]).reshape(n, 3)
    g[0] = 0
    rms = g[1:].square().mean().sqrt()
    obs = torch.cat((g / rms, old / rms, last / log_scale.exp()), 1)
    x = mlp(10 * (obs * .1).tanh(), "input_encoder")
    v = layer(x, "blocks.0.norm1")
    x += layer((v.roll(1, 0) + v.roll(-1, 0)) / 2, "blocks.0.projection")
    x += mlp(layer(x, "blocks.0.norm2"), "blocks.0.mlp", f.gelu)
    x = layer(x, "output_norm")
    log_scale += 2 * (mlp(x.mean(0), "scale_head") / 2).tanh() - 1
    old, last = g, mlp(x, "direction_head").tanh() * log_scale.exp()
    results.append({"log": log_scale.tolist(), "update": last.flatten().tolist()})
    last[0] = 0
print(json.dumps(results))
