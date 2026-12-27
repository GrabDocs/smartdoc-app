import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import FileNameText from '../../../components/FileNameText';
import AssignFieldsCanvas, {
  type SignerStyle,
} from '../../../components/signatures/AssignFieldsCanvas';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { apiService } from '../../../services/api';
import { getEnvelope, putFieldAssignments } from '../../../services/envelopeApi';
import {
  getFillableTemplate,
  isPdfConvertingError,
  type FillableTemplate,
} from '../../../services/fillableApi';
import { saveDraftStep } from '../../../services/signatureSessionCache';
import type { EnvelopeDocument, EnvelopeRecipient } from '../../../types/signature';
import {
  signersWithoutFields,
  validateSignerFieldCoverage,
} from '../../../utils/signatureAssignmentCoverage';
import {
  applySavedAssignments,
  assignRemaining,
  countUnassigned,
  fieldTypeLabel,
  inReadingOrder,
  nextUnassigned,
  plainFormFields,
  signerColor,
  signerDisplayName,
  signerTags,
  toAssignableFields,
  toAssignmentInputs,
  toggleAssignment,
  type AssignableField,
  type AssignDocument,
  type AssignmentMap,
} from '../../../utils/signatureFieldAssign';
import { useAuth } from '../../context/auth';

const MAX_CONVERT_ATTEMPTS = 40;

export default function AssignFieldsScreen() {
  const { envelopeId } = useLocalSearchParams<{ envelopeId: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const colors = useThemeColors();
  const { user } = useAuth();

  const [signers, setSigners] = useState<EnvelopeRecipient[]>([]);
  const [documents, setDocuments] = useState<AssignDocument[]>([]);
  const [assignments, setAssignments] = useState<AssignmentMap>({});
  const [history, setHistory] = useState<AssignmentMap[]>([]);
  const [activeSignerId, setActiveSignerId] = useState<number | null>(null);
  const [activeDocId, setActiveDocId] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState<{ key: string; nonce: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);

  const showField = useCallback((field: AssignableField) => {
    setActiveDocId(field.documentId);
    if (field.page != null) setPage(field.page);
    setFocus((prev) => ({ key: field.key, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!envelopeId) {
        setLoading(false);
        setLoadError('Missing envelope');
        return;
      }
      setLoading(true);
      setConverting(false);
      setLoadError(null);
      try {
        const { envelope } = await getEnvelope(envelopeId);
        if (cancelled) return;
        const nextSigners = (envelope.recipients ?? []).filter((r) => r.role === 'signer');
        const sources = [...(envelope.documents ?? [])]
          .filter((d) => d.source_type !== 'attachment')
          .sort((a, b) => a.order_index - b.order_index);
        const loaded = await Promise.all(
          sources.map((d) =>
            loadDocument(d, {
              isCancelled: () => cancelled,
              onConverting: () => {
                if (!cancelled) setConverting(true);
              },
            }),
          ),
        );
        if (cancelled) return;
        const result = applySavedAssignments(
          loaded,
          envelope.field_assignments ?? [],
          nextSigners.map((s) => s.id),
        );
        const visible = result.documents.filter((d) => d.fields.length || d.notice);
        const first =
          nextUnassigned(visible, result.assignments, null) ??
          visible.flatMap((d) => inReadingOrder(d.fields))[0];
        setSigners(nextSigners);
        setDocuments(visible);
        setAssignments(result.assignments);
        setHistory([]);
        dirtyRef.current = false;
        setActiveSignerId(nextSigners[0]?.id ?? null);
        setActiveDocId(first?.documentId ?? visible[0]?.id ?? null);
        setPage(first?.page ?? 0);
        setFocus(first ? { key: first.key, nonce: 0 } : null);
      } catch (e: unknown) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Failed to load fields');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [envelopeId, reloadNonce]);

  const signerStyles = useMemo(() => {
    const tags = signerTags(signers);
    const map: Record<number, SignerStyle> = {};
    signers.forEach((s, i) => {
      map[s.id] = { name: signerDisplayName(s), tag: tags[i], color: signerColor(i) };
    });
    return map;
  }, [signers]);

  const allFields = useMemo(() => documents.flatMap((d) => d.fields), [documents]);
  const inputs = useMemo(
    () => toAssignmentInputs(documents, assignments),
    [assignments, documents],
  );
  const activeDoc = documents.find((d) => d.id === activeDocId) ?? documents[0];
  const activeSigner = activeSignerId != null ? signerStyles[activeSignerId] : undefined;
  const multipleSigners = signers.length > 1;
  const unassigned = countUnassigned(allFields, assignments);
  const unassignedHere = activeDoc ? countUnassigned(activeDoc.fields, assignments) : 0;
  const missingSigner = signersWithoutFields(signers, inputs)[0];
  const complete = unassigned === 0 && !missingSigner;
  const hasFields = allFields.length > 0;
  const canProceed =
    !loading && !loadError && signers.length > 0 && (complete || !hasFields);

  const change = (next: AssignmentMap) => {
    setHistory((prev) => [...prev, assignments]);
    setAssignments(next);
    dirtyRef.current = true;
  };

  const handleFieldPress = (field: AssignableField) => {
    if (activeSignerId == null || !multipleSigners) return;
    change(toggleAssignment(assignments, field.key, activeSignerId));
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setAssignments(previous);
    setHistory(history.slice(0, -1));
    dirtyRef.current = true;
  };

  const selectDocument = (doc: AssignDocument) => {
    const target = nextUnassigned([doc], assignments, null) ?? inReadingOrder(doc.fields)[0];
    setActiveDocId(doc.id);
    setPage(target?.page ?? 0);
    setFocus((prev) => (target ? { key: target.key, nonce: (prev?.nonce ?? 0) + 1 } : null));
  };

  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;

  // Leaving with unsaved choices: offer to keep them.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!dirtyRef.current || !envelopeId) return;
        e.preventDefault();
        const leave = () => {
          dirtyRef.current = false;
          navigation.dispatch(e.data.action);
        };
        Alert.alert('Save your field assignments?', undefined, [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: leave },
          {
            text: 'Save',
            onPress: () => {
              putFieldAssignments(envelopeId, inputsRef.current).then(leave, (err: unknown) =>
                Alert.alert('Could not save', err instanceof Error ? err.message : 'Try again'),
              );
            } },
        ]);
      }),
    [envelopeId, navigation],
  );

  const handleNext = async () => {
    if (!envelopeId || !canProceed || saving) return;
    if (!inputs.length) {
      Alert.alert('No fields', 'Send without signature fields?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: () =>
            router.push(
              `/signatures/create/review?envelopeId=${envelopeId}&acknowledgeOnly=1` as any,
            ) },
      ]);
      return;
    }
    const check = validateSignerFieldCoverage(signers, inputs);
    if (!check.ok) {
      Alert.alert('Assign fields', check.message);
      return;
    }
    setSaving(true);
    try {
      await putFieldAssignments(envelopeId, inputs);
      dirtyRef.current = false;
      await saveDraftStep(user?.id, envelopeId, 'review');
      router.push(`/signatures/create/review?envelopeId=${envelopeId}` as any);
    } catch (e: unknown) {
      Alert.alert('Error', e instanceof Error ? e.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  const renderFieldRow = (field: AssignableField) => {
    const owner = assignments[field.key];
    const signer = owner != null ? signerStyles[owner] : undefined;
    const typeLabel = fieldTypeLabel(field.type);
    return (
      <TouchableOpacity
        key={field.key}
        disabled={!multipleSigners}
        onPress={() => handleFieldPress(field)}
        accessibilityRole="button"
        accessibilityLabel={`${field.label}, ${
          signer ? `assigned to ${signer.name}` : 'no signer yet'
        }`}
        style={[
          styles.fieldRow,
          {
            backgroundColor: colors.card,
            borderColor: focus?.key === field.key ? colors.primary : colors.border },
        ]}
      >
        <View style={styles.fieldRowText}>
          <Text style={[styles.fieldLabel, { color: colors.text }]} numberOfLines={2}>
            {field.label}
          </Text>
          {typeLabel !== field.label ? (
            <Text style={[styles.small, { color: colors.textSecondary }]}>{typeLabel}</Text>
          ) : null}
        </View>
        {signer ? (
          <>
            <Text style={[styles.small, styles.ownerName, { color: colors.text }]} numberOfLines={1}>
              {signer.name}
            </Text>
            <SignerBadge signer={signer} />
          </>
        ) : (
          <Text style={[styles.small, { color: colors.textSecondary }]}>No signer yet</Text>
        )}
      </TouchableOpacity>
    );
  };

  const unplaced = activeDoc
    ? activeDoc.fields.filter((f) => f.page == null || !activeDoc.pageImages[f.page])
    : [];

  const renderDocument = () => {
    if (!activeDoc) {
      return (
        <View style={styles.centered}>
          <Text style={[styles.message, { color: colors.textSecondary }]}>
            These documents have no fields to assign.
          </Text>
        </View>
      );
    }
    if (activeDoc.pageImages.length) {
      return (
        <AssignFieldsCanvas
          key={activeDoc.id}
          pageImages={activeDoc.pageImages}
          page={Math.min(page, activeDoc.pageImages.length - 1)}
          onPageChange={setPage}
          fields={activeDoc.fields}
          assignments={assignments}
          signerStyles={signerStyles}
          focus={focus}
          readOnly={!multipleSigners}
          onFieldPress={handleFieldPress}
          footer={
            unplaced.length ? (
              <View style={styles.list}>
                <Text style={[styles.fieldLabel, { color: colors.text }]}>
                  Fields not shown on a page
                </Text>
                {unplaced.map(renderFieldRow)}
              </View>
            ) : null
          }
        />
      );
    }
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.list}>
        {activeDoc.notice ? (
          <Text style={[styles.message, { color: colors.textSecondary }]}>{activeDoc.notice}</Text>
        ) : null}
        {activeDoc.fields.map(renderFieldRow)}
      </ScrollView>
    );
  };

  const renderStatus = () => {
    if (!hasFields) return null;
    if (unassigned > 0) {
      return (
        <View style={styles.statusRow}>
          <Text style={[styles.statusText, { color: colors.text }]}>
            {unassigned === 1 ? '1 field needs a signer' : `${unassigned} fields need a signer`}
          </Text>
          <TouchableOpacity
            style={styles.textButton}
            accessibilityRole="button"
            onPress={() => {
              const next = nextUnassigned(documents, assignments, focus?.key ?? null);
              if (next) showField(next);
            }}
          >
            <Text style={[styles.textButtonLabel, { color: colors.tint }]}>Show next</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (missingSigner) {
      return (
        <View style={styles.statusRow}>
          <Text style={[styles.statusText, { color: colors.text }]}>
            {signerDisplayName(missingSigner)} has no fields yet. Every signer needs at least one.
          </Text>
          {activeSignerId !== missingSigner.id ? (
            <TouchableOpacity
              style={styles.textButton}
              accessibilityRole="button"
              onPress={() => setActiveSignerId(missingSigner.id)}
            >
              <Text style={[styles.textButtonLabel, { color: colors.tint }]}>Choose fields</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      );
    }
    return (
      <View style={styles.statusRow}>
        <Ionicons name="checkmark-circle" size={20} color={colors.success} />
        <Text style={[styles.statusText, { color: colors.text }]}>Every field has a signer</Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.headerBackground }]}>
        <AppBackButton />
        <AppHeaderTitle>Assign fields</AppHeaderTitle>
        {history.length ? (
          <TouchableOpacity
            onPress={undo}
            style={styles.undo}
            accessibilityRole="button"
            accessibilityLabel="Undo last change"
          >
            <Ionicons name="arrow-undo-outline" size={24} color={colors.text} />
          </TouchableOpacity>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.message, { color: colors.textSecondary }]}>
            {converting
              ? 'Preparing the document. This can take longer the first time.'
              : 'Loading fields…'}
          </Text>
        </View>
      ) : loadError ? (
        <View style={styles.centered}>
          <Text style={[styles.message, { color: colors.error }]}>{loadError}</Text>
          <TouchableOpacity
            style={styles.textButton}
            accessibilityRole="button"
            onPress={() => setReloadNonce((n) => n + 1)}
          >
            <Text style={[styles.textButtonLabel, { color: colors.tint }]}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          {hasFields && multipleSigners ? (
            <View style={styles.signerSection}>
              <Text style={[styles.prompt, { color: colors.text }]}>
                Pick a signer, then tap the fields they should fill in.
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {signers.map((s) => {
                  const style = signerStyles[s.id];
                  const active = s.id === activeSignerId;
                  const count = inputs.filter((a) => a.recipient_id === s.id).length;
                  return (
                    <TouchableOpacity
                      key={s.id}
                      onPress={() => setActiveSignerId(s.id)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`${style.name}, ${count === 1 ? '1 field' : `${count} fields`}`}
                      style={[
                        styles.signerChip,
                        {
                          borderColor: active ? style.color : colors.border,
                          backgroundColor: active ? `${style.color}1F` : colors.card },
                      ]}
                    >
                      <SignerBadge signer={style} />
                      <View style={styles.chipText}>
                        <Text
                          style={[styles.chipName, { color: colors.text }]}
                          numberOfLines={1}
                        >
                          {style.name}
                        </Text>
                        <Text style={[styles.small, { color: colors.textSecondary }]}>
                          {count === 1 ? '1 field' : `${count} fields`}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
              {unassignedHere > 0 && activeSigner && activeDoc ? (
                <TouchableOpacity
                  style={[styles.textButton, styles.bulkButton]}
                  accessibilityRole="button"
                  onPress={() =>
                    change(assignRemaining(assignments, activeDoc.fields, activeSignerId!))
                  }
                >
                  <Text
                    style={[styles.textButtonLabel, { color: colors.tint }]}
                    numberOfLines={1}
                  >
                    Give the {unassignedHere} left{documents.length > 1 ? ' in this document' : ''} to{' '}
                    {activeSigner.name.split(' ')[0]}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : hasFields && signers[0] ? (
            <Text style={[styles.prompt, styles.signerSection, { color: colors.text }]}>
              {signerDisplayName(signers[0])} is the only signer, so every field is theirs.
            </Text>
          ) : null}

          {documents.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.docTabs}
              contentContainerStyle={styles.chipRow}
            >
              {documents.map((doc) => {
                const active = doc.id === activeDoc?.id;
                const left = countUnassigned(doc.fields, assignments);
                return (
                  <TouchableOpacity
                    key={doc.id}
                    onPress={() => selectDocument(doc)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${doc.name}, ${left} left to assign`}
                    style={[
                      styles.docTab,
                      { borderBottomColor: active ? colors.primary : 'transparent' },
                    ]}
                  >
                    <FileNameText
                      name={doc.name}
                      style={[
                        styles.docTabName,
                        { color: active ? colors.text : colors.textSecondary },
                      ]}
                    />
                    {left > 0 ? (
                      <Text style={[styles.small, { color: colors.textSecondary }]}>
                        {left} left
                      </Text>
                    ) : doc.fields.length ? (
                      <Ionicons name="checkmark" size={16} color={colors.success} />
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}

          <View style={styles.document}>{renderDocument()}</View>

          <View style={[styles.footer, { borderColor: colors.border }]}>
            {renderStatus()}
            <FeedbackTouchable
              style={[
                styles.nextBtn,
                { backgroundColor: colors.primary, opacity: canProceed && !saving ? 1 : 0.5 },
              ]}
              disabled={!canProceed || saving}
              loading={saving}
              onPress={handleNext}
              spinnerColor="#fff"
              replaceWithSpinner={false}
            >
              <Text style={styles.nextText}>{saving ? 'Saving…' : 'Next: Review'}</Text>
            </FeedbackTouchable>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

function SignerBadge({ signer }: { signer: SignerStyle }) {
  return (
    <View style={[styles.badge, { backgroundColor: signer.color }]}>
      <Text style={styles.badgeText} allowFontScaling={false}>
        {signer.tag}
      </Text>
    </View>
  );
}

interface LoadOptions {
  isCancelled: () => boolean;
  onConverting: () => void;
}

async function loadDocument(doc: EnvelopeDocument, options: LoadOptions): Promise<AssignDocument> {
  const base: AssignDocument = {
    id: doc.id,
    name: doc.display_name,
    pageImages: [],
    fields: [],
  };
  if (doc.source_type === 'fillable' && doc.fillable_template_id) {
    const template = await loadTemplate(doc.fillable_template_id, options);
    return {
      ...base,
      pageImages: template.page_images ?? [],
      fields: toAssignableFields(doc.id, template.json_fields?.fields ?? []),
    };
  }
  if (doc.source_type === 'form' && doc.user_form_id) {
    const res = await apiService.getFormById(doc.user_form_id);
    const form = (res as { form?: { json_fields?: unknown } }).form;
    const { fields, structured } = plainFormFields(form?.json_fields);
    return {
      ...base,
      fields: toAssignableFields(doc.id, fields),
      notice: structured
        ? 'This form can only be assigned field by field on the web. Assignments saved there are listed here.'
        : undefined,
    };
  }
  return base;
}

/** Office files convert on first open; keep asking until the pages exist. */
async function loadTemplate(id: number, options: LoadOptions): Promise<FillableTemplate> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await getFillableTemplate(id);
    } catch (e: unknown) {
      if (!isPdfConvertingError(e) || attempt >= MAX_CONVERT_ATTEMPTS || options.isCancelled()) {
        throw e;
      }
      options.onConverting();
      await new Promise((resolve) => setTimeout(resolve, e.retry_after * 1000));
    }
  }
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  undo: { width: 44, height: 44, marginVertical: -8, alignItems: 'center', justifyContent: 'center' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  message: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  signerSection: { paddingBottom: 8 },
  prompt: { fontSize: 15, lineHeight: 20, paddingHorizontal: 14, marginBottom: 8 },
  chipRow: { paddingHorizontal: 14, gap: 8 },
  signerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    maxWidth: 220,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 2,
    borderRadius: 10 },
  chipText: { flexShrink: 1 },
  chipName: { fontSize: 14, fontWeight: '600' },
  badge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  small: { fontSize: 13 },
  textButton: { minHeight: 44, justifyContent: 'center' },
  textButtonLabel: { fontSize: 15, fontWeight: '600' },
  bulkButton: { paddingHorizontal: 14, alignSelf: 'flex-start' },
  docTabs: { flexGrow: 0 },
  docTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    maxWidth: 220,
    paddingHorizontal: 4,
    marginRight: 8,
    borderBottomWidth: 2 },
  docTabName: { fontSize: 14, fontWeight: '600' },
  document: { flex: 1 },
  list: { padding: 14, gap: 8 },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 8 },
  fieldRowText: { flex: 1, minWidth: 0 },
  fieldLabel: { fontSize: 15, fontWeight: '500' },
  ownerName: { maxWidth: 120 },
  footer: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  statusText: { flex: 1, fontSize: 14, lineHeight: 19 },
  nextBtn: { padding: 14, borderRadius: 8, alignItems: 'center' },
  nextText: { color: '#fff', fontWeight: '700', fontSize: 16 } });
