import React from 'react';
import { Redirect } from 'expo-router';

export default function StandaloneMarketRedirect() {
  return <Redirect href={'/(tabs)/market' as any} />;
}
