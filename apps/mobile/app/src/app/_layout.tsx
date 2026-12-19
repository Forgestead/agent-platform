import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Forgestead' }} />
      <Stack.Screen name="pair" options={{ title: '허브에 기기 등록' }} />
    </Stack>
  );
}
