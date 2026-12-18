import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { ShareIntentProvider } from 'expo-share-intent';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
// Register background GPS Co-Pilot task on app startup
import '../src/services/copilotTask';

const queryClient = new QueryClient();

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ShareIntentProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: '#F4F7FB' },
              headerShadowVisible: false,
              headerTintColor: '#0F1E2E',
              headerTitleStyle: { fontWeight: '800' },
              contentStyle: { backgroundColor: '#F4F7FB' },
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen
              name="copilot"
              options={{
                title: 'Co-Pilot HUD',
                presentation: 'card',
              }}
            />
          </Stack>
        </QueryClientProvider>
      </ShareIntentProvider>
    </SafeAreaProvider>
  );
}
