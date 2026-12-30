import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import PhoneNumberInput from '../PhoneNumberInput';
import PlanUpgradeNotice from '../PlanUpgradeNotice';
import { usePlanFeature } from '../../hooks/usePlanFeature';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { RecipientInput } from '../../types/signature';
import {
  addCc,
  addSigner,
  canMoveSigner,
  canUngroup,
  canGroupWithPrevious,
  moveSigner,
  removeRecipient,
  ungroup,
  signerSteps,
  groupWithPrevious,
} from '../../utils/signatureRecipients';

interface Props {
  recipients: RecipientInput[];
  onChange: (recipients: RecipientInput[]) => void;
}

export default function RecipientEditor({ recipients, onChange }: Props) {
  const colors = useThemeColors();
  const canVerifySigners = usePlanFeature('feature_signer_verification');
  const steps = signerSteps(recipients);
  const ccs = recipients
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => r.role === 'cc');

  const update = (index: number, patch: Partial<RecipientInput>) => {
    onChange(recipients.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const iconButton = (
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    enabled: boolean,
    onPress: () => void,
    color = colors.text,
  ) => (
    <TouchableOpacity
      onPress={onPress}
      disabled={!enabled}
      style={[styles.iconButton, { opacity: enabled ? 1 : 0.3 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
    >
      <Ionicons name={icon} size={22} color={color} />
    </TouchableOpacity>
  );

  const textButton = (label: string, onPress: () => void) => (
    <TouchableOpacity onPress={onPress} style={styles.textButton} accessibilityRole="button">
      <Text style={[styles.textButtonLabel, { color: colors.tint }]}>{label}</Text>
    </TouchableOpacity>
  );

  const renderPerson = (index: number, position: number, stepSize: number) => {
    const r = recipients[index];
    const who = r.name?.trim() || r.email.trim() || `signer ${position}`;
    return (
      <View
        key={index}
        style={[styles.person, position > 1 ? { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth } : null]}
      >
        {stepSize > 1 ? (
          <Text style={[styles.small, { color: colors.textSecondary }]}>Signer {position}</Text>
        ) : null}
        <TextInput
          style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
          placeholder="Email"
          placeholderTextColor={colors.textSecondary}
          value={r.email}
          onChangeText={(email) => update(index, { email })}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          importantForAutofill="yes"
          accessibilityLabel={`Email for ${who}`}
        />
        <TextInput
          style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
          placeholder="Name (optional)"
          placeholderTextColor={colors.textSecondary}
          value={r.name ?? ''}
          onChangeText={(name) => update(index, { name })}
          autoComplete="name"
          textContentType="name"
          importantForAutofill="yes"
          accessibilityLabel={`Name for ${who}`}
        />
        {canVerifySigners ? (
          <>
        <View style={styles.switchRow}>
          <Text style={{ color: colors.text, flex: 1 }}>Require phone verification</Text>
          <Switch
            value={Boolean(r.phone_verification_required)}
            onValueChange={(phone_verification_required) =>
              update(index, {
                phone_verification_required,
                ...(phone_verification_required ? {} : { phone_number: undefined }),
              })
            }
            accessibilityLabel={`Require phone verification for ${who}`}
          />
        </View>
        {r.phone_verification_required ? (
          <View style={styles.phoneInputWrap}>
            <PhoneNumberInput
              value={r.phone_number ?? ''}
              onChange={(phone_number) => update(index, { phone_number })}
              placeholder="Phone number"
            />
          </View>
        ) : null}
          </>
        ) : null}
        <View style={styles.actions}>
          {steps.length > 1 || stepSize > 1 ? (
            <>
              {iconButton('chevron-up', `Move ${who} earlier`, canMoveSigner(recipients, index, -1), () =>
                onChange(moveSigner(recipients, index, -1)),
              )}
              {iconButton('chevron-down', `Move ${who} later`, canMoveSigner(recipients, index, 1), () =>
                onChange(moveSigner(recipients, index, 1)),
              )}
            </>
          ) : null}
          <View style={styles.groupActions}>
            {canGroupWithPrevious(recipients, index)
              ? textButton('Group with previous', () => onChange(groupWithPrevious(recipients, index)))
              : null}
            {canUngroup(recipients, index)
              ? textButton('Ungroup', () => onChange(ungroup(recipients, index)))
              : null}
          </View>
          {iconButton('trash-outline', `Remove ${who}`, true, () => onChange(removeRecipient(recipients, index)), colors.error)}
        </View>
      </View>
    );
  };

  return (
    <View>
      <Text style={[styles.hint, { color: colors.textSecondary }]}>
        {steps.length
          ? 'Signers complete the document in order. Use "Group with previous" for parallel signing.'
          : 'Add at least one signer to continue.'}
      </Text>
      {steps.map((step, stepIndex) => {
        const shared = step.indexes.length > 1;
        return (
          <View
            key={step.orderIndex}
            style={[styles.step, { borderColor: shared ? colors.tint : colors.border, backgroundColor: colors.card }]}
          >
            <View style={styles.stepHeader}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>Step {stepIndex + 1}</Text>
              {shared ? (
                <Text style={[styles.small, styles.parallel, { color: colors.tint, backgroundColor: colors.surface }]}>
                  Parallel — sign in any order
                </Text>
              ) : null}
            </View>
            {step.indexes.map((index, i) => renderPerson(index, i + 1, step.indexes.length))}
          </View>
        );
      })}

      {!canVerifySigners && steps.length > 0 ? (
        <PlanUpgradeNotice feature="feature_signer_verification" compact />
      ) : null}

      {ccs.length ? (
        <View style={[styles.step, { borderColor: colors.border, borderStyle: 'dashed', backgroundColor: colors.card }]}>
          <Text style={[styles.stepTitle, { color: colors.text, marginBottom: 8 }]}>CC (notified when complete)</Text>
          {ccs.map(({ r, index }) => (
            <View key={index} style={styles.ccRow}>
              <View style={{ flex: 1 }}>
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                  placeholder="Email"
                  placeholderTextColor={colors.textSecondary}
                  value={r.email}
                  onChangeText={(email) => update(index, { email })}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  accessibilityLabel="CC email"
                />
                <TextInput
                  style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.background }]}
                  placeholder="Name (optional)"
                  placeholderTextColor={colors.textSecondary}
                  value={r.name ?? ''}
                  onChangeText={(name) => update(index, { name })}
                  accessibilityLabel="CC name"
                />
              </View>
              {iconButton('trash-outline', 'Remove CC', true, () => onChange(removeRecipient(recipients, index)), colors.error)}
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.addRow}>
        <TouchableOpacity
          style={[styles.addBtn, { borderColor: colors.tint }]}
          onPress={() => onChange(addSigner(recipients))}
          accessibilityRole="button"
        >
          <Text style={{ color: colors.tint, fontWeight: '600' }}>+ Add signer</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.addBtn, { borderColor: colors.border }]}
          onPress={() => onChange(addCc(recipients))}
          accessibilityRole="button"
        >
          <Text style={{ color: colors.text }}>+ Add CC</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  hint: { fontSize: 14, lineHeight: 19, marginBottom: 12 },
  step: { borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 12 },
  stepHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  stepTitle: { fontSize: 15, fontWeight: '700' },
  parallel: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden' },
  person: { paddingTop: 4 },
  small: { fontSize: 13, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
    fontSize: 16,
  },
  phoneInputWrap: { marginBottom: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4, gap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  groupActions: { flex: 1, flexDirection: 'row', flexWrap: 'wrap' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  textButtonLabel: { fontSize: 15, fontWeight: '600' },
  ccRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  addRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  addBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
