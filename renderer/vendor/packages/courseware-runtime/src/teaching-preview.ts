/** Browser-only primitives shared by the fixed player and the native editor preview. */
export { SpeechCueScheduler } from "./player/lib/playback/speech-cue-scheduler";
export { buildEvenOddPath } from "./player/components/slide-renderer/Editor/spotlightGeometry";
import { AudioPlayer } from './player/lib/utils/audio-player';
import { createTeachingTimelinePreview as createPagePreview } from './teaching-timeline-preview';
export { nativeMotionPreset } from './generated-native-motion';
export { evaluateQuestionAnswer } from './question-response';

// WiseOffice disposes each page before starting the next. WebKit grants playback per element.
const lessonAudio = new AudioPlayer();

export function primeTeachingPlayback() {
  lessonAudio.prime();
}

export function createTeachingTimelinePreview(input: Parameters<typeof createPagePreview>[0]) {
  return createPagePreview(input, lessonAudio);
}
