import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import TaskCalendar from '../../components/tasks/TaskCalendar';
import TaskRow from '../../components/tasks/TaskRow';
import { Card, EmptyState, Notice, SectionHeader, TASK_ACCENT, useTaskPalette } from '../../components/tasks/taskUi';
import {
  chooseConditionClient,
  confirmCondition,
  createBoard,
  getTaskQueues,
  listBoards,
  loadPreferredTaskTimezone,
  preferredTaskTimezone,
  queryTasks,
  taskIsDone,
  updateTask,
  type Task,
  type TaskBoardSummary,
  type TaskCondition,
} from '../../services/tasksApi';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import { bucketTasks } from '../../utils/taskSchedule';

type Tab = 'list' | 'calendar' | 'boards';

const TABS: { key: Tab; label: string }[] = [
  { key: 'list', label: 'My work' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'boards', label: 'Boards' },
];

export default function TasksScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useTaskPalette();
  const [tab, setTab] = useState<Tab>('list');
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [clientChoice, setClientChoice] = useState<TaskCondition[]>([]);
  const [confirmQueue, setConfirmQueue] = useState<TaskCondition[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyTasks, setBusyTasks] = useState<number[]>([]);
  const [busyReview, setBusyReview] = useState<number | null>(null);
  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());

  const load = useCallback(async () => {
    try {
      const [boardRows, queues, mine] = await Promise.all([
        listBoards(),
        getTaskQueues(),
        queryTasks({ scope: 'mine', status: 'open' }),
      ]);
      setBoards(boardRows);
      setClientChoice(queues.client_choice || []);
      setConfirmQueue(queues.confirm || []);
      setTasks(mine);
      setLoaded(true);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useFocusEffect(useCallback(() => { void loadPreferredTaskTimezone().then(setTimeZone); }, []));

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const buckets = useMemo(() => bucketTasks(tasks, timeZone), [tasks, timeZone]);
  const reviewCount = clientChoice.length + confirmQueue.length;

  const openTask = (taskId: number) => router.push(`/tasks/${taskId}` as any);
  const openCreate = () => router.push('/tasks/create' as any);

  const toggleComplete = async (task: Task, override = false) => {
    setBusyTasks((ids) => [...ids, task.id]);
    try {
      await updateTask(task.id, override ? { completed: true, override: true } : { completed: !taskIsDone(task) });
      await load();
    } catch (err: any) {
      if (!override && err?.response?.data?.code === 'required_items_open') {
        Alert.alert('Required items are still open', 'Complete this task anyway?', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Complete anyway', onPress: () => void toggleComplete(task, true) },
        ]);
      } else {
        Alert.alert('Task not updated', 'Check your connection and try again.');
      }
    } finally {
      setBusyTasks((ids) => ids.filter((id) => id !== task.id));
    }
  };

  const resolveReview = async (conditionId: number, action: () => Promise<unknown>) => {
    setBusyReview(conditionId);
    try {
      await action();
      await load();
    } catch {
      Alert.alert('Change not saved', 'Check your connection and try again.');
    } finally {
      setBusyReview(null);
    }
  };

  const saveBoard = async () => {
    const name = newBoardName.trim();
    if (!name || creatingBoard) return;
    setCreatingBoard(true);
    try {
      const board = await createBoard({ name });
      setNewBoardName('');
      router.push(`/tasks/board/${board.id}` as any);
    } catch {
      Alert.alert('Board not created', 'Check your connection and try again.');
    } finally {
      setCreatingBoard(false);
    }
  };

  const renderTasks = (items: Task[]) => (
    <Card palette={palette}>
      {items.map((task, index) => (
        <TaskRow
          key={task.id}
          task={task}
          first={index === 0}
          busy={busyTasks.includes(task.id)}
          timeZone={timeZone}
          palette={palette}
          onOpen={() => openTask(task.id)}
          onToggle={() => void toggleComplete(task)}
        />
      ))}
    </Card>
  );

  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border };

  const renderReview = () => (
    <View style={styles.section}>
      <SectionHeader label="Needs review" count={reviewCount} palette={palette} />
      <Card palette={palette}>
        {clientChoice.map((item, index) => (
          <View key={`c-${item.id}`} style={[styles.reviewItem, index > 0 && divider]}>
            <TouchableOpacity onPress={() => openTask(item.task_id)} accessibilityRole="button">
              <Text numberOfLines={2} style={[styles.rowTitle, { color: palette.text }]}>
                {item.task_title || item.label || 'Untitled task'}
              </Text>
              <Text style={[styles.meta, { color: palette.muted }]}>Which client is this for?</Text>
            </TouchableOpacity>
            {(item.candidate_clients || []).length > 0 ? (
              <View style={styles.choices}>
                {(item.candidate_clients || []).map((client) => (
                  <TouchableOpacity
                    key={client.id}
                    disabled={busyReview !== null}
                    onPress={() => void resolveReview(item.id, () => chooseConditionClient(item.id, { client_id: client.id }))}
                    accessibilityRole="button"
                    style={[styles.outlineButton, { borderColor: palette.border, opacity: busyReview === item.id ? 0.5 : 1 }]}
                  >
                    <Text numberOfLines={1} style={[styles.outlineButtonText, { color: palette.accent }]}>{client.display_name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </View>
        ))}
        {confirmQueue.map((item, index) => (
          <View key={`q-${item.id}`} style={[styles.reviewItem, styles.reviewConfirm, (index > 0 || clientChoice.length > 0) && divider]}>
            <TouchableOpacity style={styles.flex} onPress={() => openTask(item.task_id)} accessibilityRole="button">
              <Text numberOfLines={2} style={[styles.rowTitle, { color: palette.text }]}>
                {item.task_title || item.label || 'Untitled task'}
              </Text>
              <Text numberOfLines={1} style={[styles.meta, { color: palette.muted }]}>
                {item.task_title && item.label ? item.label : 'Match found'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={busyReview !== null}
              onPress={() => void resolveReview(item.id, () => confirmCondition(item.id, true))}
              accessibilityRole="button"
              style={[styles.outlineButton, { borderColor: palette.border, opacity: busyReview === item.id ? 0.5 : 1 }]}
            >
              <Text style={[styles.outlineButtonText, { color: palette.accent }]}>Confirm</Text>
            </TouchableOpacity>
          </View>
        ))}
      </Card>
    </View>
  );

  const renderList = () => (
    <>
      {reviewCount > 0 ? renderReview() : null}
      {buckets.map((bucket) => (
        <View key={bucket.key} style={styles.section}>
          <SectionHeader
            label={bucket.label}
            count={bucket.items.length}
            color={bucket.key === 'overdue' ? palette.danger : undefined}
            palette={palette}
          />
          {renderTasks(bucket.items)}
        </View>
      ))}
      {tasks.length === 0 ? (
        <EmptyState
          icon="checkmark-done-outline"
          title="No open tasks"
          body="Tasks assigned to you will show up here."
          actionLabel="New task"
          onAction={openCreate}
          palette={palette}
        />
      ) : null}
    </>
  );

  const renderBoards = () => (
    <>
      <View style={[styles.newBoard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <TextInput
          value={newBoardName}
          onChangeText={setNewBoardName}
          onSubmitEditing={() => void saveBoard()}
          returnKeyType="done"
          placeholder="New board name"
          placeholderTextColor={palette.muted}
          accessibilityLabel="New board name"
          style={[styles.newBoardInput, { color: palette.text }]}
        />
        <TouchableOpacity
          disabled={creatingBoard || !newBoardName.trim()}
          onPress={() => void saveBoard()}
          accessibilityRole="button"
          style={styles.newBoardButton}
        >
          {creatingBoard ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <Text style={[styles.outlineButtonText, { color: newBoardName.trim() ? palette.accent : palette.muted }]}>Create</Text>
          )}
        </TouchableOpacity>
      </View>
      {boards.length > 0 ? (
        <Card palette={palette}>
          {boards.map((board, index) => (
            <TouchableOpacity
              key={board.id}
              onPress={() => router.push(`/tasks/board/${board.id}` as any)}
              accessibilityRole="button"
              style={[styles.boardRow, index > 0 && divider]}
            >
              <View style={[styles.boardSwatch, { backgroundColor: board.color || TASK_ACCENT }]} />
              <View style={styles.flex}>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: palette.text }]}>{board.name}</Text>
                <Text style={[styles.meta, { color: palette.muted }]}>
                  {board.open_count ?? 0} open
                  {(board.overdue_count || 0) > 0 ? (
                    <Text style={{ color: palette.danger }}>{` · ${board.overdue_count} overdue`}</Text>
                  ) : null}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={palette.muted} />
            </TouchableOpacity>
          ))}
        </Card>
      ) : (
        <EmptyState icon="albums-outline" title="No boards yet" body="Create a board to group related tasks." palette={palette} />
      )}
    </>
  );

  const renderContent = () => {
    if (!loaded && loadFailed) {
      return (
        <EmptyState
          icon="cloud-offline-outline"
          title="Tasks didn't load"
          body="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => { setLoadFailed(false); void load(); }}
          palette={palette}
        />
      );
    }
    if (!loaded) return <ActivityIndicator style={styles.loading} color={palette.accent} />;
    if (tab === 'calendar') return <TaskCalendar tasks={tasks} timeZone={timeZone} palette={palette} renderTasks={renderTasks} />;
    if (tab === 'boards') return renderBoards();
    return renderList();
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Tasks</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          <TouchableOpacity onPress={openCreate} style={appHeaderButtonStyle} accessibilityRole="button" accessibilityLabel="New task">
            <AppHeaderIcon name="add-circle" color={palette.accent} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={[styles.tabs, { backgroundColor: palette.track }]} accessibilityRole="tablist">
        {TABS.map((item) => {
          const selected = tab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              onPress={() => setTab(item.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.tab, selected && { backgroundColor: palette.segment }]}
            >
              <Text numberOfLines={1} style={[styles.tabText, { color: selected ? palette.text : palette.muted }]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.accent} colors={[TASK_ACCENT]} />}
        contentContainerStyle={[styles.content, { paddingBottom: persistentBottomNavContentPad(insets.bottom) }]}
      >
        {loaded && loadFailed ? (
          <Notice text="Couldn't refresh your tasks." actionLabel="Try again" onAction={() => void refresh()} palette={palette} />
        ) : null}
        {renderContent()}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  tabs: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 4, padding: 3, borderRadius: 10 },
  tab: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 8, paddingHorizontal: 6 },
  tabText: { fontSize: 14, fontWeight: '600' },
  content: { paddingHorizontal: 16, paddingTop: 16 },
  loading: { marginTop: 48 },

  section: { marginBottom: 24 },

  rowTitle: { flexShrink: 1, flexGrow: 1, fontSize: 16, lineHeight: 21, fontWeight: '500' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },

  reviewItem: { padding: 14 },
  reviewConfirm: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  outlineButton: { minHeight: 40, maxWidth: '100%', justifyContent: 'center', borderWidth: 1, borderRadius: 8, paddingHorizontal: 14 },
  outlineButtonText: { fontSize: 14, fontWeight: '600' },

  newBoard: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, marginBottom: 16 },
  newBoardInput: { flex: 1, minHeight: 48, fontSize: 16, paddingHorizontal: 14, paddingVertical: 10 },
  newBoardButton: { minWidth: 76, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  boardSwatch: { width: 12, height: 12, borderRadius: 3 },

});
