import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import {
  Card,
  EmptyState,
  kitStyles,
  ListRow,
  Notice,
  SectionHeader,
  TextAction,
  useScreenPalette,
} from '../../components/ui/screenKit';
import { listAssistPeople } from '../../services/assistApi';
import { PlanFeatureGate } from '../../components/PlanUpgradeNotice';

type Person = { user_id: number; email?: string | null; username?: string | null; role?: string | null };
type SharedAccount = { owner_user_id: number; workspace_id: number; owner_email?: string | null; role?: string | null };
type People = { members: Person[]; shared: SharedAccount[]; workspaceId: number | null };

function roleLabel(role?: string | null): string | null {
  const text = (role || '').trim().replace(/_/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : null;
}

function AssistPeopleScreen() {
  const router = useRouter();
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
  const [people, setPeople] = useState<People | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listAssistPeople();
      setPeople({
        members: res?.members || [],
        shared: res?.accounts_i_can_view || [],
        workspaceId: res?.workspace_id || null,
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const renderPeople = (data: People) => (
    <>
      {failed ? <Notice text="Couldn't refresh this list." actionLabel="Try again" onAction={() => void refresh()} palette={palette} /> : null}
      <View style={kitStyles.section}>
        <SectionHeader label="Can see your Assist" palette={palette}>
          {data.workspaceId ? (
            <TextAction label="Manage" onPress={() => router.push('/workspaces' as any)} palette={palette} />
          ) : null}
        </SectionHeader>
        {data.members.length > 0 ? (
          <Card palette={palette}>
            {data.members.map((person, index) => (
              <ListRow
                key={person.user_id}
                first={index === 0}
                icon="person-outline"
                title={person.email || person.username || 'GrabDocs user'}
                detail={roleLabel(person.role)}
                palette={palette}
              />
            ))}
          </Card>
        ) : (
          <Text style={[kitStyles.note, { color: palette.muted }]}>
            {data.workspaceId ? 'No one else has access.' : 'Finish setting up Assist before you invite anyone.'}
          </Text>
        )}
        {data.workspaceId ? (
          <Text style={[kitStyles.note, kitStyles.help, { color: palette.muted }]}>
            To add a helper, invite them to your Assist workspace. Only people you invite can see your calls, messages and email.
          </Text>
        ) : null}
      </View>

      <View style={kitStyles.section}>
        <SectionHeader label="Shared with you" palette={palette} />
        {data.shared.length > 0 ? (
          <Card palette={palette}>
            {data.shared.map((account, index) => (
              <ListRow
                key={`${account.owner_user_id}-${account.workspace_id}`}
                first={index === 0}
                icon="people-outline"
                title={account.owner_email || 'GrabDocs user'}
                detail={roleLabel(account.role)}
                onPress={() => router.push({
                  pathname: '/assist',
                  params: { owner_user_id: String(account.owner_user_id) },
                } as any)}
                palette={palette}
              />
            ))}
          </Card>
        ) : (
          <Text style={[kitStyles.note, { color: palette.muted }]}>When someone gives you access to their Assist, it shows up here.</Text>
        )}
      </View>
    </>
  );

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>People</AppHeaderTitle>
      </View>
      <ScrollView
        style={kitStyles.flex}
        contentContainerStyle={[kitStyles.content, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[palette.fill]} />}
      >
        {people ? renderPeople(people) : failed ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="People didn't load"
            body="Check your connection and try again."
            actionLabel="Try again"
            onAction={() => { setFailed(false); void load(); }}
            palette={palette}
          />
        ) : <ActivityIndicator style={kitStyles.loading} color={palette.accent} />}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function AssistPeopleGate() {
  return (
    <PlanFeatureGate feature="feature_assist" title="People">
      <AssistPeopleScreen />
    </PlanFeatureGate>
  );
}
