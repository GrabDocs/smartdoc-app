/** Edit an existing Intake. Mount it to open it, so the form starts from the current values. */

import React, { useEffect, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService } from '../../services/api';
import { getClient, getClientsForItem, primaryEmail, setItemClients } from '../../services/clientsApi';
import type { Intake, ReminderPreset } from '../../types/intake';
import { invalidEmailsMessage } from '../../utils/emailValidation';
import {
  buildIntakeSenderList,
  checklistItemsFromIntake,
  filterValidSenders,
  getInvalidSenderEmails,
  hasSenderEmail,
  prefillSendersWithEmail,
  primaryEmailFromSenders,
  syncIntakeChecklistItems,
} from '../../utils/intakeSenders';
import ClientsButton from '../clients/ClientsButton';
import SaveToDestinationPicker, { saveToFromRecord } from '../SaveToDestinationPicker';
import {
  ChecklistEditor,
  DateField,
  Field,
  ReminderPicker,
  reminderPayload,
  SendersEditor,
  SwitchRow,
  useIntakeFormStyles,
} from './IntakeFormParts';
import IntakeSheet from './IntakeSheet';

interface Props {
  intake: Intake;
  onClose: () => void;
  onSaved: () => void;
}

const PRESETS: ReminderPreset[] = ['gentle', 'standard', 'urgent', 'custom'];

export default function IntakeEditSheet({ intake, onClose, onSaved }: Props) {
  const colors = useThemeColors();
  const styles = useIntakeFormStyles();
  const [title, setTitle] = useState(intake.title);
  const [clientName, setClientName] = useState(intake.client_name || '');
  const [clientIds, setClientIds] = useState<number[]>([]);
  const [clientsReady, setClientsReady] = useState(false);
  const [dueAt, setDueAt] = useState(intake.due_at ? intake.due_at.slice(0, 10) : '');
  const [saveTo, setSaveTo] = useState(() => saveToFromRecord(intake as any));
  const [preset, setPreset] = useState<ReminderPreset>(() => {
    const saved = intake.reminder_preset || 'standard';
    return PRESETS.includes(saved) ? saved : 'custom';
  });
  const [custom, setCustom] = useState({
    first: intake.reminder_first_after_hours || 48,
    repeat: intake.reminder_repeat_every_hours || 72,
    max: intake.reminder_max_count || 4,
  });
  const [remindersOn, setRemindersOn] = useState(intake.reminder_enabled);
  const [autoVerify, setAutoVerify] = useState(intake.auto_verify_high_confidence);
  const [senders, setSenders] = useState(() =>
    buildIntakeSenderList(intake.authorized_senders, intake.client_primary_email),
  );
  const [items, setItems] = useState(() => checklistItemsFromIntake(intake.items));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getClientsForItem('intake', intake.id)
      .then((linked) => {
        if (cancelled) return;
        setClientIds(linked.map((c) => c.id));
        setClientsReady(true);
      })
      .catch(() => {
        /* Leave the saved links alone if they could not be read. */
      });
    return () => {
      cancelled = true;
    };
  }, [intake.id]);

  const changeClients = async (ids: number[]) => {
    setClientIds(ids);
    setClientsReady(true);
    if (!ids[0] || (clientName.trim() && hasSenderEmail(senders))) return;
    try {
      const client = await getClient(ids[0]);
      setClientName((prev) => (prev.trim() ? prev : client.display_name));
      const email = primaryEmail(client);
      if (email) setSenders((prev) => prefillSendersWithEmail(prev, email));
    } catch {
      /* The user can still type the details. */
    }
  };

  const save = async () => {
    const invalid = getInvalidSenderEmails(senders);
    const validSenders = filterValidSenders(senders);
    const problem = !title.trim()
      ? 'Title is required'
      : !items.some((i) => i.label.trim())
        ? 'Add at least one document'
        : !dueAt
          ? 'Due date is required'
          : invalid.length
            ? invalidEmailsMessage(invalid)
            : !clientName.trim() && !clientIds.length
              ? 'Client name is required'
              : !validSenders.length
                ? 'Add at least one sender email'
                : null;
    if (problem) {
      Alert.alert('Check the form', problem);
      return;
    }

    setSaving(true);
    try {
      const response = await apiService.updateIntake(intake.id, {
        title: title.trim(),
        client_name: clientName.trim() || null,
        client_primary_email: primaryEmailFromSenders(validSenders),
        authorized_senders: validSenders,
        due_at: dueAt,
        destination_folder_id: saveTo.destination_folder_id,
        save_to_type: saveTo.save_to_type,
        save_to_connection_id: saveTo.save_to_connection_id,
        save_to_external_folder_id: saveTo.save_to_external_folder_id,
        save_to_external_folder_path: saveTo.save_to_external_folder_path,
        reminder_enabled: remindersOn,
        auto_verify_high_confidence: autoVerify,
        ...reminderPayload(preset, custom),
      });
      if (!response.success) {
        Alert.alert('Error', response.message || 'Failed to update Intake');
        return;
      }

      await syncIntakeChecklistItems(intake.id, intake.items || [], items, {
        add: (id, data) => apiService.addIntakeItem(id, data),
        update: (id, itemId, data) => apiService.updateIntakeItem(id, itemId, data),
        remove: (id, itemId) => apiService.deleteIntakeItem(id, itemId),
      });

      if (clientsReady) {
        try {
          await setItemClients({ client_ids: clientIds, item_type: 'intake', item_id: intake.id });
          if (intake.upload_link_id) {
            await setItemClients({
              client_ids: clientIds,
              item_type: 'file_upload_link',
              item_id: intake.upload_link_id,
            });
          }
        } catch (linkErr) {
          console.error('Error linking clients to intake:', linkErr);
        }
      }
      onSaved();
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update Intake');
    } finally {
      setSaving(false);
    }
  };

  return (
    <IntakeSheet title="Edit Intake" saving={saving} onCancel={onClose} onSave={save}>
      <View style={styles.card}>
        <Field label="Title" required>
          <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={300} />
        </Field>
        <DateField label="Due date" required value={dueAt} onChange={setDueAt} />
      </View>

      <View style={styles.card}>
        <View style={[styles.row, { marginBottom: 12 }]}>
          <Text style={[styles.cardTitle, styles.flex]}>Client</Text>
          <ClientsButton selectedClientIds={clientIds} onChange={changeClients} allowCreate compact />
        </View>
        <Field label="Name" required>
          <TextInput
            style={styles.input}
            value={clientName}
            onChangeText={setClientName}
            placeholder="Client or company"
            placeholderTextColor={colors.textSecondary}
          />
        </Field>
        <Text style={styles.label}>Who can send files</Text>
        <SendersEditor senders={senders} onChange={setSenders} />
      </View>

      <View style={styles.card}>
        <Text style={[styles.cardTitle, { marginBottom: 12 }]}>Documents to collect</Text>
        <ChecklistEditor items={items} onChange={setItems} />
      </View>

      <View style={styles.card}>
        <Text style={[styles.cardTitle, { marginBottom: 4 }]}>Reminders</Text>
        <SwitchRow label="Send reminders" value={remindersOn} onChange={setRemindersOn} />
        {remindersOn ? (
          <ReminderPicker
            preset={preset}
            custom={custom}
            onChange={(nextPreset, nextCustom) => {
              setPreset(nextPreset);
              setCustom(nextCustom);
            }}
          />
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Where files go</Text>
        <SaveToDestinationPicker
          value={saveTo}
          onChange={setSaveTo}
          workspaceId={intake.workspace_id}
          storageKey={`save_to_draft:intake_edit_${intake.id}`}
          getFormDraft={() => ({ editSaveTo: saveTo, editTitle: title, editClientName: clientName })}
        />
        <SwitchRow
          label="Verify strong matches for me"
          help="Files that match at 95% or higher skip your review."
          value={autoVerify}
          onChange={setAutoVerify}
        />
      </View>
    </IntakeSheet>
  );
}
