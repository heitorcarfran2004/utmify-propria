# Ajudante de transcricao do agente de acesso remoto (Whisper, roda no PC).
# Carrega o modelo uma vez e fica esperando: cada linha na entrada e um JSON {"arquivo": "..."},
# cada linha na saida e {"ok": true, "texto": "..."} ou {"ok": false, "erro": "..."}.
# O agente fecha este processo depois de alguns minutos sem audio (libera a memoria).
import json
import os
import sys
import warnings

warnings.filterwarnings('ignore')
MODELO = os.environ.get('REMOTO_WHISPER', 'small')


def responde(o):
    sys.stdout.write(json.dumps(o) + '\n')
    sys.stdout.flush()


try:
    import whisper
    modelo = whisper.load_model(MODELO)
except Exception as e:  # sem whisper ou sem modelo
    responde({'ok': False, 'erro': 'Whisper nao abriu: %s' % e, 'pronto': False})
    sys.exit(1)

responde({'ok': True, 'pronto': True, 'modelo': MODELO})
for linha in sys.stdin:
    linha = linha.strip()
    if not linha:
        continue
    try:
        pedido = json.loads(linha)
        r = modelo.transcribe(pedido['arquivo'], language='pt', fp16=False, temperature=0,
                              condition_on_previous_text=False,
                              initial_prompt='Mensagem de voz para o Claude, assistente de programação.')
        segs = [s for s in r.get("segments", []) if not (s.get("no_speech_prob", 0) > 0.6 and s.get("avg_logprob", 0) < -1.0)]
        responde({"ok": True, "texto": " ".join(s["text"].strip() for s in segs).strip()})
    except Exception as e:
        responde({'ok': False, 'erro': str(e)[:500]})
