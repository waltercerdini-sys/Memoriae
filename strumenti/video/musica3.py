"""
Base musicale per il video di MEMORIAE – versione con pianoforte vero (campioni di un pianoforte a coda).
20 secondi, 120 bpm, 10 battute, re maggiore. Composizione originale costruita attorno al ritornello
scelto da Walter (si–la–sol–si bemolle | la–fa diesis–re, sul sol, sol minore e re).

Campioni: pacchetto open source «tonejs-instrument-piano-mp3» (una nota registrata per ogni semitono).
"""
import subprocess
import numpy as np
from scipy.io import wavfile
from scipy.signal import fftconvolve, butter, sosfilt

SR = 44100
BPM = 120
BEAT = 60 / BPM
DUR = 20.0
N = int(SR * DUR)
CAMPIONI = '/home/claude/campioni/pkg/package'
NOMI = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B']
_cache = {}


def campione(m):
    """Nota MIDI → campione del pianoforte (stereo, float)."""
    if m not in _cache:
        nome = f'{NOMI[m % 12]}{m // 12 - 1}.mp3'
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f'{CAMPIONI}/{nome}', '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                             capture_output=True, check=True).stdout
        _cache[m] = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)
    return _cache[m]


out = np.zeros((N, 2))


def suona(m, start_beat, durata_beat, vel, pedale=0.0):
    """Suona una nota: il suono naturale del pianoforte, smorzato quando si alza il tasto (più tardi con il pedale)."""
    s = campione(m)
    i = int(start_beat * BEAT * SR)
    tenuta = (durata_beat * BEAT + pedale)
    n = min(len(s), int((tenuta + 0.35) * SR), N - i)
    if n <= 0:
        return
    x = s[:n].copy()
    k = int(tenuta * SR)
    if k < n:  # smorzatore: 0,35 s di discesa
        x[k:] *= np.linspace(1, 0, n - k)[:, None] ** 2
    out[i:i + n] += vel * x


# Accordi: (inizio in tempi, durata in tempi, basso, note della mano destra)
G, GM6, D, EM7, A7 = (43, [59, 62, 67]), (43, [58, 62, 64, 67]), (38, [62, 66, 69, 73]), (40, [59, 62, 64, 67]), (45, [61, 64, 67, 69])
BM7, A = (35, [59, 62, 66, 69]), (45, [61, 64, 69])
giro = [
    (0, 2, *G), (2, 2, *GM6), (4, 4, *D),          # battute 1–2: ritornello
    (8, 4, *EM7), (12, 4, *A7),                    # battute 3–4: risposta
    (16, 2, *G), (18, 2, *GM6), (20, 4, *D),       # battute 5–6: ritornello
    (24, 4, *BM7), (28, 4, *A),                    # battute 7–8: seconda risposta
    (32, 2, *G), (34, 2, *GM6), (36, 4, *D),       # battute 9–10: ritornello finale
]
for inizio, lung, basso, note in giro:
    finale = inizio == 36
    # Mano sinistra: basso con l'ottava, pedale.
    suona(basso, inizio, lung, 0.55, pedale=0.3)
    suona(basso + 12, inizio + (1 if lung == 4 else 0.5), lung - (1 if lung == 4 else 0.5), 0.3, pedale=0.3)
    # Mano destra: accordo spezzato in crome, leggero.
    ordine = [0, 1, 2, 1, 3, 2, 1, 2]
    passi = lung * 2 if not finale else len(note)
    for k in range(passi):
        nota = note[ordine[k % 8] % len(note)] if not finale else note[k]
        dur = 0.5 if not finale else lung - k * 0.5
        suona(nota, inizio + k * 0.5, dur, 0.22 if k % 2 == 0 else 0.16, pedale=0.25)

# Melodia (battuta da 0, tempo, nota, durata in tempi). Ritornello tre volte, con una risposta in mezzo.
ritornello = [(0, 0.0, 83, 1.0), (0, 1.0, 81, 1.0), (0, 2.0, 79, 1.0), (0, 3.0, 82, 1.0),
              (1, 0.0, 81, 1.0), (1, 1.0, 78, 1.0), (1, 2.0, 74, 2.0)]
# Seconda volta più «sillabata»: pam-pa pam pam, con lo slancio verso la risposta.
ritornello_mosso = [(0, 0.0, 83, 0.75), (0, 0.75, 81, 0.25), (0, 1.0, 79, 1.0), (0, 2.0, 82, 0.75), (0, 2.75, 81, 0.25), (0, 3.0, 79, 1.0),
                    (1, 0.0, 81, 0.75), (1, 0.75, 78, 0.25), (1, 1.0, 74, 1.5), (1, 2.5, 76, 0.5), (1, 3.0, 78, 0.5), (1, 3.5, 81, 0.5)]
risposta2 = [(0, 0.0, 78, 0.75), (0, 0.75, 76, 0.25), (0, 1.0, 74, 1.0), (0, 2.0, 78, 1.0), (0, 3.0, 81, 1.0),
             (1, 0.0, 79, 1.5), (1, 1.5, 78, 0.5), (1, 2.0, 76, 1.5), (1, 3.5, 81, 0.5)]
risposta = [(0, 0.0, 79, 0.75), (0, 0.75, 78, 0.25), (0, 1.0, 76, 1.0), (0, 2.0, 81, 1.0), (0, 3.0, 79, 1.0),
            (1, 0.0, 78, 1.5), (1, 1.5, 76, 0.5), (1, 2.0, 73, 1.5), (1, 3.5, 81, 0.5)]
melodia = ([(b, t, m, d) for b, t, m, d in ritornello]
           + [(b + 2, t, m, d) for b, t, m, d in risposta]
           + [(b + 4, t, m, d) for b, t, m, d in ritornello_mosso]
           + [(b + 6, t, m, d) for b, t, m, d in risposta2]
           + [(b + 8, t, m, d) for b, t, m, d in ritornello])
for b, t, m, d in melodia:
    lunga = d >= 1.5
    suona(m, b * 4 + t, d, 0.62 if lunga else 0.52, pedale=0.4 if lunga else 0.1)

# Sala: un riverbero discreto, poi un velo di calore sugli acuti.
TT = np.arange(N) / SR
def ir(seme):
    r = np.random.default_rng(seme)
    t = np.arange(int(SR * 1.8)) / SR
    return r.standard_normal(len(t)) * np.exp(-t * 3.2) * 0.012

st = np.stack([out[:, 0] + 0.5 * fftconvolve(out[:, 0], ir(1))[:N], out[:, 1] + 0.5 * fftconvolve(out[:, 1], ir(2))[:N]], axis=1)
st = sosfilt(butter(1, 9000, btype='low', fs=SR, output='sos'), st, axis=0)
st *= (np.minimum(1, TT / 0.3) * np.clip((DUR - TT) / 1.5, 0, 1))[:, None]
st /= np.max(np.abs(st)) / 0.89
wavfile.write('/home/claude/video/musica3-piano.wav', SR, (st * 32767).astype(np.int16))
print('ok')
