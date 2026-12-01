"""Export NVIDIA FastConformer Arabic (hybrid) to ONNX, CTC head, int8, split in <50 MB parts + config for the app."""
import json, os, subprocess
import nemo.collections.asr as nemo_asr
m = nemo_asr.models.ASRModel.from_pretrained('nvidia/stt_ar_fastconformer_hybrid_large_pcd_v1.0').eval()
m.change_decoding_strategy(decoder_type='ctc')
m.set_export_config({'decoder_type': 'ctc'})
os.makedirs('fc', exist_ok=True)
m.export('fc/model.onnx')
vocab = list(m.decoder.vocabulary) if hasattr(m.decoder, 'vocabulary') else list(m.ctc_decoder.vocabulary)
pre = m.cfg.preprocessor
json.dump({'vocab': vocab, 'blank': len(vocab), 'preprocessor': {k: (v if isinstance(v, (int, float, str, bool, type(None))) else str(v)) for k, v in dict(pre).items()},
           'tokenizer': str(m.cfg.get('tokenizer', {}))}, open('fc/config.json', 'w'), ensure_ascii=False, indent=1)
from onnxruntime.quantization import quantize_dynamic, QuantType
quantize_dynamic('fc/model.onnx', 'fc/model.int8.onnx', weight_type=QuantType.QInt8, op_types_to_quantize=['MatMul', 'Gemm'])  # pas de ConvInteger : non pris en charge par ONNX Runtime natif
import onnx
mo = onnx.load('fc/model.int8.onnx'); print([ (i.name, [d.dim_param or d.dim_value for d in i.type.tensor_type.shape.dim]) for i in mo.graph.input], [o.name for o in mo.graph.output])
os.remove('fc/model.onnx')
print(os.path.getsize('fc/model.int8.onnx') / 1e6, 'MB')
# reference: features + logits for a test clip, to validate the browser front-end later
import numpy as np, soundfile as sf, torch
