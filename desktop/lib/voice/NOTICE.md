# Lumina's own voice: what it is made of

The desktop app uses all of it. Lumina's website and iPhone apps use it too, on Lumina's server (`server/speak.js`), with the English model in half precision (`kokoro-v1.0.fp16.onnx`, from the same place).

Everything here is under the Apache License 2.0 (<https://www.apache.org/licenses/LICENSE-2.0>).

| Part | From | Changed |
| --- | --- | --- |
| `kokoro-v1.0.int8.onnx` (downloaded), `data/voice-*.bin` | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) by hexgrad, exported by [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) | twelve voices, stored at half precision; "Dawn" and the added Thai voices are mixes made in `host.js` |
| `kokoro_thai.onnx`, `thai_som.npy` (downloaded), `vocab.json` | [FastThaiG2P v0.3.0](https://github.com/awslabs/FastThaiG2P), Copyright Amazon.com, Inc. or its affiliates | no |
| `data/th.tsv.gz`, `thai.js` | FastThaiG2P's word list and rules; word splitting from [PyThaiNLP](https://github.com/PyThaiNLP/pythainlp) | rewritten in JavaScript, with English words, chat spelling and spoken clock times added |
| `data/en.tsv.gz`, `english.js` | [misaki](https://github.com/hexgrad/misaki) by hexgrad | the American lists joined; rules rewritten in JavaScript and shortened |

The speech library is [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT).
`desktop/scripts/voice-data.py` makes the files in `data/`.
