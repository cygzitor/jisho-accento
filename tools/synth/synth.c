/* Ponte minimo fra JavaScript e hts_engine: riceve etichette full-context,
   restituisce campioni PCM in virgola mobile. */
#include <stdlib.h>
#include <string.h>
#include "HTS_engine.h"

#define EXPORT(n) __attribute__((export_name(n)))

static HTS_Engine engine;
static float *pcm = NULL;
static int n_samples = 0;
static float *f0 = NULL; /* log F0 per fotogramma, da scrivere fra prepare() e render() */
static int *durations = NULL; /* fotogrammi per etichetta */

EXPORT("alloc") void *synth_alloc(int n) { return malloc(n); }
EXPORT("release") void synth_release(void *p) { free(p); }

/* La voce viene letta dal file virtuale "voice" fornito dall'host WASI. */
EXPORT("init") int synth_init(void) {
  char *voices[1] = {"/voice"};
  HTS_Engine_initialize(&engine);
  if (!HTS_Engine_load(&engine, voices, 1)) return 0;
  return (int)HTS_Engine_get_sampling_frequency(&engine);
}

/* Fase 1: dalle etichette (separate da '\n') a durate e parametri spettrali.
   Restituisce il numero di fotogrammi. */
EXPORT("prepare") int synth_prepare(char *labels, double speed) {
  int n = 0, i, j, k = 0, frames;
  static char *lines[1024];
  for (char *p = strtok(labels, "\n"); p && n < 1024; p = strtok(NULL, "\n")) lines[n++] = p;
  HTS_Engine_refresh(&engine);
  HTS_Engine_set_speed(&engine, speed);
  if (!HTS_Engine_generate_state_sequence_from_strings(&engine, lines, n)) return 0;
  if (!HTS_Engine_generate_parameter_sequence(&engine)) return 0;
  free(durations);
  durations = calloc(n, sizeof(int));
  for (i = 0; i < n; i++)
    for (j = 0; j < (int)HTS_Engine_get_nstate(&engine); j++)
      durations[i] += (int)HTS_Engine_get_state_duration(&engine, k++);
  frames = (int)engine.pss.total_frame;
  free(f0);
  f0 = calloc(frames, sizeof(float));
  return frames;
}
EXPORT("durations") int *synth_durations(void) { return durations; }
EXPORT("f0") float *synth_f0(void) { return f0; }

/* Fase 2: sostituisce l'intonazione del modello con f0[] (solo nei fotogrammi
   sonori) e genera l'audio. Restituisce il numero di campioni. */
EXPORT("render") int synth_render(void) {
  HTS_PStream *lf0 = &engine.pss.pstream[1];
  int i, voiced = 0;
  for (i = 0; i < (int)engine.pss.total_frame; i++)
    if (lf0->msd_flag[i]) lf0->par[voiced++][0] = f0[i];
  if (!HTS_Engine_generate_sample_sequence(&engine)) return 0;
  n_samples = (int)HTS_Engine_get_nsamples(&engine);
  free(pcm);
  pcm = malloc(sizeof(float) * n_samples);
  for (i = 0; i < n_samples; i++) pcm[i] = (float)(HTS_Engine_get_generated_speech(&engine, i) / 32768.0);
  HTS_Engine_refresh(&engine);
  return n_samples;
}
EXPORT("samples") float *synth_samples(void) { return pcm; }
