// Narration of the promo video with ElevenLabs: one clip per line of narration.json,
// written to assets/audio/<lang>/sN.m4a, measured durations in assets/audio/durations.json.
// Reads ELEVENLABS_API_KEY from the environment or from ELEVENLABS_ENV_FILE
// (default ~/.config/youtube-chaine/.env). Each line is cached by its text and settings
// in tools/demo-video/.work/tts-cache, so unchanged lines are not paid twice.
// Usage: node tools/demo-video/promo/narrate.mjs [fr|en]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const CACHE = join(here, '..', '.work', 'tts-cache');
const AUDIO = join(here, 'assets', 'audio');

// Thierry (professional voice, Quebec French), also the voice of the partner video.
// The multilingual model reads the English lines with the same voice.
const VOICE_ID = 'S3EMTLF63LOyQFQA2vOC';
const MODEL = 'eleven_multilingual_v2';
const SETTINGS = { stability: 0.5, similarity_boost: 0.75, style: 0.2, use_speaker_boost: true };
// Lines too long for their slot in index.html are sped up here (atempo), keyed by lang then line number.
const TEMPO = { en: { 3: 1.07 } };

const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const probe = (file) => Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).trim());

function elevenKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  const file = process.env.ELEVENLABS_ENV_FILE ?? join(homedir(), '.config', 'youtube-chaine', '.env');
  const line = readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith('ELEVENLABS_API_KEY='));
  if (!line) throw new Error(`ELEVENLABS_API_KEY not found in ${file}`);
  return line.slice('ELEVENLABS_API_KEY='.length).trim().replace(/^["']|["']$/g, '');
}

async function tts(text, lang, prev, next) {
  const body = { text, model_id: MODEL, language_code: lang, voice_settings: SETTINGS, previous_text: prev, next_text: next };
  const hash = createHash('sha1').update(JSON.stringify([VOICE_ID, body])).digest('hex').slice(0, 16);
  const mp3 = join(CACHE, `${hash}.mp3`);
  if (!existsSync(mp3)) {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': elevenKey(), 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
    writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
  }
  return mp3;
}

const narration = JSON.parse(readFileSync(join(here, 'narration.json'), 'utf8'));
const durationsFile = join(AUDIO, 'durations.json');
const durations = existsSync(durationsFile) ? JSON.parse(readFileSync(durationsFile, 'utf8')) : {};
const langs = process.argv[2] ? [process.argv[2]] : Object.keys(narration);
mkdirSync(CACHE, { recursive: true });

for (const lang of langs) {
  const lines = narration[lang];
  mkdirSync(join(AUDIO, lang), { recursive: true });
  durations[lang] = [];
  for (const [i, text] of lines.entries()) {
    const mp3 = await tts(text, lang, lines[i - 1], lines[i + 1]);
    const out = join(AUDIO, lang, `s${i + 1}.m4a`);
    const tempo = TEMPO[lang]?.[i + 1];
    // trim the silence ElevenLabs leaves at both ends, with micro fades so the cuts do not click
    sh('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp3, '-af',
      'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,afade=t=in:d=0.012,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,afade=t=in:d=0.04,areverse' + (tempo ? `,atempo=${tempo}` : ''),
      '-ar', '48000', '-ac', '2', '-c:a', 'aac', '-b:a', '160k', out]);
    durations[lang].push(+probe(out).toFixed(2));
  }
  console.log(lang, durations[lang].join(' '));
}

writeFileSync(durationsFile, JSON.stringify(durations, null, 2));
