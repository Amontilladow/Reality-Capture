import { useEffect } from 'react';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { colors } from '../theme/colors';
import { useAuthStore } from '../store/auth.store';
import { usePushStore } from '../store/push.store';
import { usePushNotifications, usePushTaps } from '../hooks/usePushNotifications';
import { openTarget } from '../lib/push/openTarget';
import { navigationRef } from './ref';
import { markNotificationRead } from '../lib/notifications.api';
import { registerBackgroundSync, startNetworkTriggeredSync, stopNetworkTriggeredSync } from '../lib/sync';

import LoginScreen from '../screens/auth/LoginScreen';
import ProjectsScreen from '../screens/ProjectsScreen';
import ProjectDetailScreen from '../screens/ProjectDetailScreen';
import CaptureSessionScreen from '../screens/CaptureSessionScreen';
import CameraScreen from '../screens/CameraScreen';
import CaptureHistoryScreen from '../screens/CaptureHistoryScreen';
import SyncStatusScreen from '../screens/SyncStatusScreen';
import ProfileScreen from '../screens/ProfileScreen';
import Viewer360Screen from '../screens/Viewer360Screen';
import NotificationsScreen from '../screens/NotificationsScreen';
import IssueDetailScreen from '../screens/IssueDetailScreen';
import RecordWebScreen from '../screens/RecordWebScreen';
import TodayScreen from '../screens/TodayScreen';
import IssuesScreen from '../screens/IssuesScreen';
import IssueCreateScreen from '../screens/IssueCreateScreen';

export type ProjectsStackParamList = {
  ProjectsList: undefined;
  ProjectDetail: { projectId: string; projectName: string };
  CaptureSession: { projectId: string; projectName: string; locationId?: string; locationLabel?: string };
  Camera: {
    projectId: string;
    captureType: 'photo_360' | 'photo_standard' | 'video';
    locationId?: string;
    phase?: string | null;
    title?: string | null;
    description?: string | null;
  };
  Viewer360: { projectId: string; locationId: string };
};

export type TodayStackParamList = {
  Today: undefined;
  IssueDetail: { projectId: string; issueId: string };
  RecordWeb: { path: string };
};

export type IssuesStackParamList = {
  IssuesList: undefined;
  IssueCreate: { projectId: string; projectName: string };
  IssueDetail: { projectId: string; issueId: string };
};

export type NotificationsStackParamList = {
  Notifications: undefined;
  IssueDetail: { projectId: string; issueId: string };
  RecordWeb: { path: string };
};

export type ProfileStackParamList = {
  Profile: undefined;
  History: undefined;
  Sync: undefined;
};

const ProjectsStack = createNativeStackNavigator<ProjectsStackParamList>();
const TodayStack = createNativeStackNavigator<TodayStackParamList>();
const IssuesStack = createNativeStackNavigator<IssuesStackParamList>();
const NotificationsStack = createNativeStackNavigator<NotificationsStackParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();
const Tabs = createBottomTabNavigator();

const screenOptions = {
  headerStyle: { backgroundColor: colors.base900 },
  headerTintColor: colors.ink100,
  headerTitleStyle: { fontWeight: '700' as const },
  contentStyle: { backgroundColor: colors.base950 },
};

function ProjectsStackNavigator() {
  return (
    <ProjectsStack.Navigator screenOptions={screenOptions}>
      <ProjectsStack.Screen name="ProjectsList" component={ProjectsScreen} options={{ title: 'Projects' }} />
      <ProjectsStack.Screen
        name="ProjectDetail"
        component={ProjectDetailScreen}
        options={({ route }) => ({ title: route.params.projectName })}
      />
      <ProjectsStack.Screen
        name="CaptureSession"
        component={CaptureSessionScreen}
        options={{ title: 'New Capture' }}
      />
      <ProjectsStack.Screen name="Camera" component={CameraScreen} options={{ headerShown: false }} />
      <ProjectsStack.Screen
        name="Viewer360"
        component={Viewer360Screen}
        options={{ title: '360° Viewer', headerStyle: { backgroundColor: colors.base950 } }}
      />
    </ProjectsStack.Navigator>
  );
}

function TodayStackNavigator() {
  return (
    <TodayStack.Navigator screenOptions={screenOptions}>
      <TodayStack.Screen name="Today" component={TodayScreen} options={{ title: 'Today' }} />
      <TodayStack.Screen name="IssueDetail" component={IssueDetailScreen} options={{ title: 'Issue' }} />
      <TodayStack.Screen name="RecordWeb" component={RecordWebScreen} options={{ title: 'Record' }} />
    </TodayStack.Navigator>
  );
}

function IssuesStackNavigator() {
  return (
    <IssuesStack.Navigator screenOptions={screenOptions}>
      <IssuesStack.Screen name="IssuesList" component={IssuesScreen} options={{ title: 'Issues' }} />
      <IssuesStack.Screen name="IssueCreate" component={IssueCreateScreen} options={{ title: 'Raise issue' }} />
      <IssuesStack.Screen name="IssueDetail" component={IssueDetailScreen} options={{ title: 'Issue' }} />
    </IssuesStack.Navigator>
  );
}

function NotificationsStackNavigator() {
  return (
    <NotificationsStack.Navigator screenOptions={screenOptions}>
      <NotificationsStack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
      <NotificationsStack.Screen name="IssueDetail" component={IssueDetailScreen} options={{ title: 'Issue' }} />
      <NotificationsStack.Screen name="RecordWeb" component={RecordWebScreen} options={{ title: 'Record' }} />
    </NotificationsStack.Navigator>
  );
}

function ProfileStackNavigator() {
  return (
    <ProfileStack.Navigator screenOptions={screenOptions}>
      <ProfileStack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
      <ProfileStack.Screen name="History" component={CaptureHistoryScreen} options={{ title: 'Capture History' }} />
      <ProfileStack.Screen name="Sync" component={SyncStatusScreen} options={{ title: 'Sync Status' }} />
    </ProfileStack.Navigator>
  );
}

const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: colors.base950,
    card: colors.base900,
    text: colors.ink100,
    border: colors.base600,
    primary: colors.signal,
  },
};

function MainTabs() {
  const unread = usePushStore((s) => s.unread);
  return (
    <Tabs.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.base900, borderTopColor: colors.base600 },
        tabBarActiveTintColor: colors.signal,
        tabBarInactiveTintColor: colors.ink500,
      }}
    >
      <Tabs.Screen name="TodayTab" component={TodayStackNavigator} options={{ title: 'Today' }} />
      <Tabs.Screen name="IssuesTab" component={IssuesStackNavigator} options={{ title: 'Issues' }} />
      <Tabs.Screen name="ProjectsTab" component={ProjectsStackNavigator} options={{ title: 'Capture' }} />
      <Tabs.Screen
        name="NotificationsTab"
        component={NotificationsStackNavigator}
        options={{ title: 'Alerts', tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined }}
      />
      <Tabs.Screen name="ProfileTab" component={ProfileStackNavigator} options={{ title: 'Profile' }} />
    </Tabs.Navigator>
  );
}

// Consumes a tapped push once the app is signed in and the navigator is ready: shows the Notification Center,
// marks the notification read, and opens its record. Mounted only while signed in, so a tap that arrives
// signed out waits in the store, the person logs in, and it resumes here.
function PushOpenHandler() {
  usePushNotifications();
  const pending = usePushStore((s) => s.pending);
  const setPending = usePushStore((s) => s.setPending);
  useEffect(() => {
    if (!pending) return;
    const tryOpen = () => {
      if (!navigationRef.isReady()) return false;
      // Land on the Alerts tab with the record on top; "back" returns to the list.
      if (pending.notificationId) markNotificationRead(pending.notificationId).catch(() => {});
      openTarget(pending.target);
      setPending(null);
      return true;
    };
    if (tryOpen()) return;
    const t = setInterval(() => { if (tryOpen()) clearInterval(t); }, 250);
    return () => clearInterval(t);
  }, [pending, setPending]);
  return null;
}

export function RootNavigator() {
  const isHydrated = useAuthStore((s) => s.isHydrated);
  const hydrate = useAuthStore((s) => s.hydrate);
  const accessToken = useAuthStore((s) => s.accessToken);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  usePushTaps();

  useEffect(() => {
    registerBackgroundSync().catch(() => {});
    startNetworkTriggeredSync();
    return () => stopNetworkTriggeredSync();
  }, []);

  if (!isHydrated) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.blueprint} />
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  return (
    <NavigationContainer theme={navTheme} ref={navigationRef}>
      {accessToken ? (<><MainTabs /><PushOpenHandler /></>) : <LoginScreen />}
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.base950, gap: 12 },
  loadingText: { color: colors.ink500, fontSize: 13 },
});
