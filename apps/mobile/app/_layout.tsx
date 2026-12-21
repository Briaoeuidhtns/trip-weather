import React from 'react';
import { PortalHost } from '@rn-primitives/portal';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { ShareIntentProvider } from 'expo-share-intent';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TripProvider } from '../src/state/TripContext';
import { useTheme } from '../src/theme';
// Register background GPS Live Drive and Google Maps auto-detect tasks on app startup
import '../src/services/copilotTask';
import '../src/services/mapsAutoDetect';

const queryClient = new QueryClient();

export default function RootLayout() {
  const { colors, isDark } = useTheme();
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <QueryClientProvider client={queryClient}>
          <TripProvider>
            <StatusBar style={isDark ? 'light' : 'dark'} />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: colors.canvas },
                headerShadowVisible: false,
                headerTintColor: colors.text,
                headerTitleStyle: { fontWeight: '800' },
                contentStyle: { backgroundColor: colors.canvas },
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="departures" options={{ title: 'Departure Planner' }} />
              <Stack.Screen name="map" options={{ title: 'Route Map' }} />
              <Stack.Screen name="charts" options={{ title: 'Forecast Curves' }} />
              <Stack.Screen name="stops/index" options={{ title: 'All Stops' }} />
              <Stack.Screen name="stops/[index]" options={{ title: 'Stop Details' }} />
              <Stack.Screen
                name="copilot"
                options={{
                  title: 'Live Drive',
                  presentation: 'card',
                }}
              />
            </Stack>
            <PortalHost />
          </TripProvider>
        </QueryClientProvider>
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}
