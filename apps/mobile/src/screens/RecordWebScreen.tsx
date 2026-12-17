import { useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors } from '../theme/colors';
import { Button } from '../components/Button';
import { WEB_BASE_URL } from '../lib/config';
import { isInternalUrl, isSafeRecordPath } from '../lib/push/webGuard';
import { webUrl } from '../lib/push/pushTarget';
import type { NotificationsStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<NotificationsStackParamList, 'RecordWeb'>;

// The exact M4OS web page for a record, inside the app. The website checks the person's access itself; the
// viewer keeps its own cookie store, so the first open may ask for the usual M4OS sign-in once, and the
// website's own session then carries later opens.
export default function RecordWebScreen({ route, navigation }: Props) {
  const { path } = route.params;
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  if (!isSafeRecordPath(path)) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>This link can't be opened</Text>
        <Button label="Back to notifications" variant="secondary" onPress={() => navigation.popToTop()} style={styles.btn} />
      </View>
    );
  }

  if (failed) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>The record could not be loaded</Text>
        <Text style={styles.body}>Check your connection and try again.</Text>
        <Button label="Try again" onPress={() => { setFailed(false); setLoading(true); setAttempt((a) => a + 1); }} style={styles.btn} />
        <Button label="Back to notifications" variant="secondary" onPress={() => navigation.popToTop()} style={styles.btn} />
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <WebView
        key={attempt}
        source={{ uri: webUrl(WEB_BASE_URL, path) }}
        style={styles.flex}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled={false}
        domStorageEnabled
        javaScriptEnabled
        originWhitelist={[WEB_BASE_URL]}
        setSupportMultipleWindows={false}
        onLoadEnd={() => setLoading(false)}
        onError={() => setFailed(true)}
        onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setFailed(true); }}
        onShouldStartLoadWithRequest={(req) => {
          if (isInternalUrl(req.url, WEB_BASE_URL)) return true;
          Linking.openURL(req.url).catch(() => {});
          return false;
        }}
      />
      {loading && <View style={styles.overlay}><ActivityIndicator color={colors.blueprint} /></View>}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.base950 },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.base950 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.base950, padding: 28 },
  title: { color: colors.ink100, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  body: { color: colors.ink500, fontSize: 13, textAlign: 'center', marginTop: 8 },
  btn: { alignSelf: 'stretch', marginTop: 12 },
});
