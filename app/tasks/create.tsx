import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import { ClientOptions, DueRow } from '../../components/tasks/taskPickers';
import {
  Card,
  DetailRow,
  EmptyState,
  PrimaryButton,
  SheetOption,
  TaskSheet,
  TextAction,
  useTaskPalette,
} from '../../components/tasks/taskUi';
import UserAvatar from '../../components/UserAvatar';
import { getClient } from '../../services/clientsApi';
import {
  addTaskLink,
  createTask,
  getBoard,
  getSourcePreview,
  getTask,
  listBoards,
  listBoardTasks,
  listPeople,
  loadPreferredTaskTimezone,
  originChipLabel,
  preferredTaskTimezone,
  queryTasks,
  reorderBoardTasks,
  reorderSubtasks,
  reorderTaskLinks,
  type Task,
  type TaskBoard,
  type TaskBoardSummary,
  type TaskDetail,
  type TaskPerson,
} from '../../services/tasksApi';
import { shortDueLabel } from '../../utils/taskSchedule';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Step = 'choice' | 'create' | 'pick' | 'place';
type AttachMode = 'subtask' | 'link';
type SheetKey = 'board' | 'group' | 'client' | 'assignees';
type Placement = {
  kind: 'task' | AttachMode;
  /** Task to open when finished. */
  openId: number;
  /** Board (for tasks) or parent task that owns the order. */
  ownerId: number;
  groupId: number | null;
  items: { id: number; label: string }[];
};

const TITLE_LIMIT = 80;

const CHOICES: { key: 'create' | AttachMode; icon: IconName; title: string; body: string }[] = [
  { key: 'create', icon: 'add-circle-outline', title: 'Create a new task', body: 'Start a task from this item.' },
  { key: 'subtask', icon: 'git-branch-outline', title: 'Add as a subtask', body: 'Put it under a task you already have.' },
  { key: 'link', icon: 'link-outline', title: 'Link to a task', body: 'Attach it to a task you already have.' },
];

const MOVES: { key: string; icon: IconName; label: string; to: (index: number, last: number) => number }[] = [
  { key: 'top', icon: 'play-skip-back-outline', label: 'Move to top', to: () => 0 },
  { key: 'up', icon: 'arrow-up', label: 'Move up', to: (index) => index - 1 },
  { key: 'down', icon: 'arrow-down', label: 'Move down', to: (index) => index + 1 },
  { key: 'bottom', icon: 'play-skip-forward-outline', label: 'Move to bottom', to: (_index, last) => last },
];

function showError(err: any, title: string) {
  Alert.alert(title, err?.response?.data?.error || 'Check your connection and try again.');
}

export default function CreateTaskScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useTaskPalette();
  const params = useLocalSearchParams<{
    board?: string;
    title?: string;
    description?: string;
    due_at?: string;
    client_id?: string;
    source_type?: string;
    source_id?: string;
  }>();
  const sourceType = params.source_type;
  const sourceId = params.source_id ? Number(params.source_id) : null;
  const hasSource = Boolean(sourceType && sourceId);

  const [step, setStep] = useState<Step>(hasSource ? 'choice' : 'create');
  const [title, setTitle] = useState((params.title || '').slice(0, TITLE_LIMIT));
  const [description, setDescription] = useState(params.description || '');
  const [dueAt, setDueAt] = useState<string | null>(params.due_at || null);
  const [timeZone, setTimeZone] = useState(() => preferredTaskTimezone());
  const [boards, setBoards] = useState<TaskBoardSummary[]>([]);
  const [boardId, setBoardId] = useState<number | null>(params.board ? Number(params.board) : null);
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [groupId, setGroupId] = useState<number | null>(null);
  const [clientId, setClientId] = useState<number | null>(params.client_id ? Number(params.client_id) : null);
  const [clientName, setClientName] = useState<string | null>(null);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const [saving, setSaving] = useState(false);

  const [attached, setAttached] = useState<Task[] | null>(hasSource ? null : []);
  const [continueAnyway, setContinueAnyway] = useState(false);
  const [mode, setMode] = useState<AttachMode>('subtask');
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Task[] | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const [parentId, setParentId] = useState<number | null>(null);
  const [parent, setParent] = useState<TaskDetail | null>(null);

  const [placement, setPlacement] = useState<Placement | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    void loadPreferredTaskTimezone().then(setTimeZone);
    listBoards().then((rows) => {
      const editable = rows.filter((item) => item.role === 'admin' || item.role === 'editor');
      setBoards(editable);
      setBoardId((current) => current || editable.find((item) => item.is_personal_default)?.id || editable[0]?.id || null);
    }).catch(() => setBoards([]));
  }, []);

  useEffect(() => {
    if (!sourceType || !sourceId) return;
    getSourcePreview(sourceType, sourceId).then((preview) => {
      setTitle((current) => (current || preview.title || '').slice(0, TITLE_LIMIT));
      setDescription((current) => current || preview.description || '');
      setDueAt((current) => current || preview.due_at || null);
      setClientId((current) => current || preview.client_id || null);
    }).catch(() => undefined);
    queryTasks({ scope: 'all', status: 'all', source_type: sourceType, source_id: sourceId })
      .then(setAttached)
      .catch(() => setAttached([]));
  }, [sourceType, sourceId]);

  useEffect(() => {
    if (!clientId || clientName) return;
    let alive = true;
    getClient(clientId).then((client) => { if (alive) setClientName(client.display_name); }).catch(() => undefined);
    return () => { alive = false; };
  }, [clientId, clientName]);

  useEffect(() => {
    let alive = true;
    if (boardId) {
      getBoard(boardId).then((next) => {
        if (!alive) return;
        setBoard(next);
        // A group only exists on its own board.
        setGroupId((current) => (next.groups.some((group) => group.id === current) ? current : next.groups[0]?.id ?? null));
      }).catch(() => { if (alive) setBoard(null); });
    }
    listPeople(boardId).then((rows) => {
      if (!alive) return;
      setPeople(rows);
      setAssigneeIds((ids) => ids.filter((personId) => rows.some((person) => person.id === personId)));
    }).catch(() => { if (alive) setPeople([]); });
    return () => { alive = false; };
  }, [boardId]);

  useEffect(() => {
    if (step !== 'pick') return;
    let alive = true;
    const handle = setTimeout(() => {
      queryTasks({ scope: 'all', status: 'open', parent_only: '1', editable: '1', q: search.trim() || undefined })
        .then((rows) => {
          if (!alive) return;
          setMatches(rows);
          setSearchFailed(false);
        })
        .catch(() => { if (alive) setSearchFailed(true); });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(handle);
    };
  }, [step, search]);

  useEffect(() => {
    setParent(null);
    if (!parentId) return;
    let alive = true;
    getTask(parentId)
      .then((task) => { if (alive) setParent(task); })
      .catch((err) => {
        if (!alive) return;
        setParentId(null);
        showError(err, "Task didn't load");
      });
    return () => { alive = false; };
  }, [parentId]);

  const alreadyOnParent = Boolean(
    parent && hasSource && (
      (parent.source_type === sourceType && parent.source_id === sourceId)
      || (parent.links || []).some((link) => link.item_type === sourceType && link.item_id === sourceId)
      || (parent.subtasks || []).some((sub) => sub.source_type === sourceType && sub.source_id === sourceId)
    ),
  );

  const finish = (taskId: number) => router.replace(`/tasks/${taskId}` as any);

  /** Offer to position the new item, or go straight to the task when it is the only one. */
  const startPlacement = (next: Placement, newId: number | null) => {
    if (next.items.length < 2) {
      finish(next.openId);
      return;
    }
    setPlacement(next);
    setSelectedId(newId ?? next.items[next.items.length - 1].id);
    setStep('place');
  };

  const saveTask = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    let task: TaskDetail;
    try {
      task = await createTask({
        title: title.trim().slice(0, TITLE_LIMIT),
        description: description.trim() || undefined,
        due_at: dueAt,
        board_id: boardId || undefined,
        group_id: groupId,
        client_id: clientId,
        assignee_ids: assigneeIds,
        source_type: sourceType || undefined,
        source_id: sourceId || undefined,
      });
    } catch (err) {
      showError(err, 'Task not created');
      setSaving(false);
      return;
    }
    // The task exists now, so a failure past this point must not lead to a second one.
    try {
      const rows = task.board_id ? await listBoardTasks(task.board_id) : [];
      startPlacement({
        kind: 'task',
        openId: task.id,
        ownerId: task.board_id || 0,
        groupId: task.group_id ?? null,
        items: rows.filter((row) => (row.group_id ?? null) === (task.group_id ?? null)).map((row) => ({ id: row.id, label: row.title })),
      }, task.id);
    } catch {
      finish(task.id);
    } finally {
      setSaving(false);
    }
  };

  const attach = async () => {
    if (!parent || !sourceType || !sourceId || alreadyOnParent || saving) return;
    setSaving(true);
    let newId: number;
    try {
      const created = mode === 'link'
        ? await addTaskLink(parent.id, { item_type: sourceType, item_id: sourceId })
        : await createTask({
          title: (title.trim() || 'Follow up').slice(0, TITLE_LIMIT),
          description: description.trim() || undefined,
          parent_task_id: parent.id,
          source_type: sourceType,
          source_id: sourceId,
        });
      newId = created.id;
    } catch (err) {
      showError(err, mode === 'link' ? 'Link not added' : 'Subtask not added');
      setSaving(false);
      return;
    }
    try {
      const detail = await getTask(parent.id);
      startPlacement({
        kind: mode,
        openId: parent.id,
        ownerId: parent.id,
        groupId: null,
        items: mode === 'link'
          ? (detail.links || []).map((link) => ({ id: link.id, label: link.label || originChipLabel(link.item_type) || 'Item' }))
          : (detail.subtasks || []).map((row) => ({ id: row.id, label: row.title })),
      }, newId);
    } catch {
      finish(parent.id);
    } finally {
      setSaving(false);
    }
  };

  const selectedIndex = placement ? placement.items.findIndex((item) => item.id === selectedId) : -1;

  const moveSelected = (to: number) => {
    if (!placement || selectedIndex < 0) return;
    const items = [...placement.items];
    const [item] = items.splice(selectedIndex, 1);
    items.splice(to, 0, item);
    setPlacement({ ...placement, items });
    if (to === 0) scrollRef.current?.scrollTo({ y: 0, animated: true });
    if (to === items.length - 1) scrollRef.current?.scrollToEnd({ animated: true });
  };

  const saveOrder = async () => {
    if (!placement || saving) return;
    setSaving(true);
    try {
      const ids = placement.items.map((item) => item.id);
      if (placement.kind === 'task') await reorderBoardTasks(placement.ownerId, placement.groupId, ids);
      else if (placement.kind === 'subtask') await reorderSubtasks(placement.ownerId, ids);
      else await reorderTaskLinks(placement.ownerId, ids);
      finish(placement.openId);
    } catch (err) {
      showError(err, 'Order not saved');
      setSaving(false);
    }
  };

  const divider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border };
  const groups = board?.groups || [];
  const assignees = people.filter((person) => assigneeIds.includes(person.id));
  const existing = attached?.[0];
  const blocked = Boolean(existing) && !continueAnyway;

  const renderChoice = () => {
    if (attached === null) return <ActivityIndicator style={styles.loading} color={palette.accent} />;
    if (existing && blocked) {
      return (
        <EmptyState
          icon="checkmark-circle-outline"
          title="Already on a task"
          body={`This item is on "${existing.title}".`}
          actionLabel="Open task"
          onAction={() => router.push(`/tasks/${existing.id}` as any)}
          palette={palette}
        />
      );
    }
    return (
      <Card palette={palette}>
        {CHOICES.map((choice, index) => (
          <TouchableOpacity
            key={choice.key}
            onPress={() => {
              if (choice.key === 'create') {
                setStep('create');
              } else {
                setMode(choice.key);
                setStep('pick');
              }
            }}
            accessibilityRole="button"
            style={[styles.choice, index > 0 && divider]}
          >
            <Ionicons name={choice.icon} size={22} color={palette.accent} />
            <View style={styles.flex}>
              <Text style={[styles.choiceTitle, { color: palette.text }]}>{choice.title}</Text>
              <Text style={[styles.choiceBody, { color: palette.muted }]}>{choice.body}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={palette.muted} />
          </TouchableOpacity>
        ))}
      </Card>
    );
  };

  const renderPick = () => (
    <>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search open tasks"
        placeholderTextColor={palette.muted}
        accessibilityLabel="Search open tasks"
        autoCorrect={false}
        style={[styles.search, { backgroundColor: palette.card, borderColor: palette.border, color: palette.text }]}
      />
      {searchFailed ? (
        <Text style={[styles.note, { color: palette.muted }]}>Tasks didn&apos;t load. Check your connection.</Text>
      ) : matches === null ? (
        <ActivityIndicator style={styles.loading} color={palette.accent} />
      ) : matches.length === 0 ? (
        <Text style={[styles.note, { color: palette.muted }]}>No open tasks found</Text>
      ) : (
        <Card palette={palette}>
          {matches.map((task, index) => (
            <View key={task.id} style={[styles.pickRow, index > 0 && divider]}>
              <SheetOption
                label={task.title}
                detail={[task.board?.name, shortDueLabel(task.due_at, timeZone)].filter(Boolean).join(' · ')}
                selected={parentId === task.id}
                onPress={() => setParentId(task.id)}
                palette={palette}
              />
            </View>
          ))}
        </Card>
      )}
    </>
  );

  const renderCreate = () => (
    <>
      <View style={styles.section}>
        <Card palette={palette}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Task title"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Task title"
            autoFocus={!hasSource && !params.title}
            maxLength={TITLE_LIMIT}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            style={[styles.titleInput, { color: palette.text }]}
          />
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Add a description"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Description"
            maxLength={4000}
            multiline
            textAlignVertical="top"
            style={[styles.descriptionInput, divider, { color: palette.text }]}
          />
        </Card>
      </View>
      <Card palette={palette}>
        <DueRow first dueAt={dueAt} timeZone={timeZone} editable onChange={setDueAt} palette={palette} />
        <DetailRow
          icon="person-outline"
          label="Assign to"
          value={assignees.length === 0 ? 'No one' : assignees.length === 1 ? assignees[0].name : `${assignees.length} people`}
          valueColor={assignees.length ? undefined : palette.muted}
          leading={assignees.length ? (
            <View style={styles.avatars}>
              {assignees.slice(0, 3).map((person, index) => (
                <UserAvatar key={person.id} person={person} size={24} style={index > 0 && styles.avatarOverlap} />
              ))}
            </View>
          ) : null}
          editable
          onPress={() => setSheet('assignees')}
          palette={palette}
        />
        <DetailRow
          icon="briefcase-outline"
          label="Client"
          value={clientId ? clientName || 'Selected client' : 'No client'}
          valueColor={clientId ? undefined : palette.muted}
          editable
          onPress={() => setSheet('client')}
          palette={palette}
        />
        <DetailRow
          icon="albums-outline"
          label="Board"
          value={boards.find((item) => item.id === boardId)?.name || board?.name || 'My Tasks'}
          editable={boards.length > 0}
          onPress={() => setSheet('board')}
          palette={palette}
        />
        {groups.length > 0 ? (
          <DetailRow
            icon="folder-outline"
            label="Group"
            value={groups.find((group) => group.id === groupId)?.name || 'No group'}
            editable
            onPress={() => setSheet('group')}
            palette={palette}
          />
        ) : null}
      </Card>
    </>
  );

  const renderPlace = () => (
    <>
      <Text style={[styles.placeHelp, { color: palette.muted }]}>
        Your item is saved. Use the arrows to move the highlighted one, or tap another to move it instead.
      </Text>
      <Card palette={palette}>
        {(placement?.items || []).map((item, index) => {
          const selected = item.id === selectedId;
          return (
            <TouchableOpacity
              key={item.id}
              onPress={() => setSelectedId(item.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[styles.placeRow, index > 0 && divider, selected && { backgroundColor: palette.tint }]}
            >
              <Text style={[styles.placeNumber, { color: palette.muted }]}>{index + 1}</Text>
              <Text numberOfLines={2} style={[styles.placeLabel, { color: palette.text }, selected && styles.placeSelected]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </Card>
    </>
  );

  const renderFooter = () => {
    if (step === 'choice') {
      return blocked ? <TextAction label="Continue anyway" onPress={() => setContinueAnyway(true)} palette={palette} /> : null;
    }
    if (step === 'create') {
      return <PrimaryButton label={saving ? 'Creating…' : 'Create task'} disabled={saving || !title.trim()} onPress={() => void saveTask()} />;
    }
    if (step === 'pick') {
      if (parent && alreadyOnParent) {
        return (
          <>
            <Text style={[styles.footerNote, { color: palette.muted }]}>This item is already on that task.</Text>
            <PrimaryButton label="Open task" onPress={() => router.push(`/tasks/${parent.id}` as any)} />
          </>
        );
      }
      return (
        <PrimaryButton
          label={saving ? 'Adding…' : mode === 'link' ? 'Link to this task' : 'Add as subtask'}
          disabled={saving || !parent}
          onPress={() => void attach()}
        />
      );
    }
    const last = (placement?.items.length || 1) - 1;
    return (
      <>
        <View style={styles.moves}>
          {MOVES.map((move) => {
            const to = move.to(selectedIndex, last);
            const disabled = saving || selectedIndex < 0 || to < 0 || to > last || to === selectedIndex;
            return (
              <TouchableOpacity
                key={move.key}
                onPress={() => moveSelected(to)}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={move.label}
                accessibilityState={{ disabled }}
                style={[styles.moveButton, { borderColor: palette.border }, disabled && styles.faded]}
              >
                <Ionicons
                  name={move.icon}
                  size={20}
                  color={palette.accent}
                  style={move.key === 'top' || move.key === 'bottom' ? styles.rotated : undefined}
                />
              </TouchableOpacity>
            );
          })}
        </View>
        <PrimaryButton label={saving ? 'Saving…' : 'Save order'} disabled={saving} onPress={() => void saveOrder()} />
      </>
    );
  };

  const headerTitle = step === 'choice'
    ? 'Add to tasks'
    : step === 'pick'
      ? mode === 'link' ? 'Link to a task' : 'Add as a subtask'
      : step === 'place' ? 'Set the order' : 'New task';
  const footer = renderFooter();

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.flex, { backgroundColor: palette.screen }]}>
      <View style={styles.header}>
        {step === 'place' ? null : (
          <AppBackButton onPress={hasSource && step !== 'choice' ? () => setStep('choice') : undefined} />
        )}
        <AppHeaderTitle>{headerTitle}</AppHeaderTitle>
        {step === 'place' && placement ? (
          <TextAction label="Skip" disabled={saving} onPress={() => finish(placement.openId)} palette={palette} />
        ) : null}
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {step === 'choice' ? renderChoice() : null}
        {step === 'pick' ? renderPick() : null}
        {step === 'create' ? renderCreate() : null}
        {step === 'place' ? renderPlace() : null}
      </ScrollView>

      {footer ? (
        <View style={[styles.footer, divider, { backgroundColor: palette.card, paddingBottom: Math.max(insets.bottom, 12) }]}>{footer}</View>
      ) : null}
      </KeyboardAvoidingView>

      <TaskSheet visible={sheet === 'board'} title="Board" onClose={() => setSheet(null)} palette={palette}>
        {boards.map((item) => (
          <SheetOption
            key={item.id}
            label={item.name}
            selected={item.id === boardId}
            onPress={() => { setBoardId(item.id); setSheet(null); }}
            palette={palette}
          />
        ))}
      </TaskSheet>

      <TaskSheet visible={sheet === 'group'} title="Group" onClose={() => setSheet(null)} palette={palette}>
        {groups.map((group) => (
          <SheetOption
            key={group.id}
            label={group.name}
            selected={group.id === groupId}
            leading={<View style={[styles.dot, { backgroundColor: group.color }]} />}
            onPress={() => { setGroupId(group.id); setSheet(null); }}
            palette={palette}
          />
        ))}
      </TaskSheet>

      <TaskSheet visible={sheet === 'client'} title="Client" onClose={() => setSheet(null)} palette={palette}>
        <ClientOptions
          currentId={clientId}
          onChoose={(client) => {
            setClientId(client?.id ?? null);
            setClientName(client?.display_name ?? null);
            setSheet(null);
          }}
          palette={palette}
        />
      </TaskSheet>

      <TaskSheet
        visible={sheet === 'assignees'}
        title="Assign to"
        onClose={() => setSheet(null)}
        footer={<PrimaryButton label="Done" onPress={() => setSheet(null)} />}
        palette={palette}
      >
        {people.length === 0 ? <Text style={[styles.note, { color: palette.muted }]}>No people found</Text> : null}
        {people.map((person) => {
          const selected = assigneeIds.includes(person.id);
          return (
            <SheetOption
              key={person.id}
              label={person.name}
              detail={person.email}
              selected={selected}
              leading={<UserAvatar person={person} size={36} />}
              onPress={() => setAssigneeIds((ids) => (selected ? ids.filter((row) => row !== person.id) : [...ids, person.id]))}
              palette={palette}
            />
          );
        })}
      </TaskSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  loading: { marginTop: 48 },
  section: { marginBottom: 16 },
  note: { fontSize: 14, paddingHorizontal: 4, paddingVertical: 12 },
  footer: { gap: 12, alignItems: 'stretch', paddingHorizontal: 16, paddingTop: 12 },
  footerNote: { fontSize: 14, textAlign: 'center' },

  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 14 },
  choiceTitle: { fontSize: 16, fontWeight: '600' },
  choiceBody: { fontSize: 14, lineHeight: 19, marginTop: 2 },

  search: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, marginBottom: 12 },
  pickRow: { paddingHorizontal: 14 },

  titleInput: { minHeight: 52, fontSize: 18, lineHeight: 24, fontWeight: '600', paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 },
  descriptionInput: { minHeight: 88, fontSize: 16, lineHeight: 22, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12 },
  avatars: { flexDirection: 'row' },
  avatarOverlap: { marginLeft: -6 },
  dot: { width: 10, height: 10, borderRadius: 5 },

  placeHelp: { fontSize: 14, lineHeight: 20, paddingHorizontal: 4, marginBottom: 12 },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 14, paddingVertical: 10 },
  placeNumber: { minWidth: 20, fontSize: 14 },
  placeLabel: { flex: 1, fontSize: 16, lineHeight: 21 },
  placeSelected: { fontWeight: '600' },
  moves: { flexDirection: 'row', gap: 8 },
  moveButton: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 10 },
  faded: { opacity: 0.35 },
  rotated: { transform: [{ rotate: '90deg' }] },
});
