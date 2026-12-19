// Register background GPS Co-Pilot & Google Maps auto-detect headless tasks at bundle load time
// so cold-started headless tasks work before the UI mounts.
import './src/services/copilotTask';
import './src/services/mapsAutoDetect';
import 'expo-router/entry';
