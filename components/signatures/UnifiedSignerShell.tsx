import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { PendingSubmission, SessionState } from '../../types/signature';
import type { NormalizedSignerSession, RuntimeField } from '../../types/signature';
import { parseFillDate } from '../../utils/fillDate';
import {
  buildSignerAutoFillDate,
  isChoiceFieldType,
  isDateFieldType,
  isMultiChoiceFieldType,
  isSignFieldType,
  parseSignerDateValue,
  runtimeDocNeedsPageImages,
} from '../../utils/signatureRuntime';
import {
  buildSignerGuideStops,
  nextSignerGuideStop,
  signerGuideActionLabel,
  type SignerGuideStop,
} from '../../utils/signerGuide';
import SigningOrderStrip from './SigningOrderStrip';
import PdfFieldRenderer from './PdfFieldRenderer';
import FormFieldRenderer from './FormFieldRenderer';
import AttachmentDocTab from './AttachmentDocTab';
import SignatureCaptureModal from './SignatureCaptureModal';
import FillDatePickerModal from './FillDatePickerModal';
import SignerChoiceModal from './SignerChoiceModal';
import type { SignerUIActions } from '../../hooks/useSignerUIState';
import AppBackButton from '../AppBackButton';
import AppHeaderTitle from '../AppHeaderTitle';
import { truncateAppHeaderTitle } from '../../utils/chatTitleDisplay';

interface Props {
  session: NormalizedSignerSession;
  fieldValues: Record<string, unknown>;
  state: SessionState;
  error: string | null;
  pendingSubmission?: PendingSubmission | null;
  ui: SignerUIActions;
  envelopeId: string;
  token?: string;
  pageCaptureRef: React.RefObject<View | null>;
  onFieldValue: (key: string, value: unknown) => void;
  onSubmit: () => void;
  onDecline: () => void;
  onBack?: () => void;
  onReloadConflict: () => void;
  /** Lazy-load page images for a document_key (multi-doc envelopes). */
  onEnsureDocumentPages?: (documentKey: string, opts?: { force?: boolean }) => void;
  /** Per-document page fetch status for loading/error UI. */
  docPagesStatus?: Record<string, 'loading' | 'error' | 'loaded'>;
}

function findField(session: NormalizedSignerSession, fieldKey: string) {
  for (const doc of session.documents) {
    const field = doc.fields.find((f) => f.key === fieldKey);
    if (field) return field;
  }
  return null;
}

/** Prefer human labels; UUID-like strings are useless in the capture chrome. */
function humanFieldLabel(field: RuntimeField | null | undefined, fallback: string): string {
  const label = field?.label?.trim();
  if (!label) return fallback;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(label)) return fallback;
  if (label.includes(':') && /^[0-9a-f-]+:\d+$/i.test(label)) return fallback;
  return label;
}

export default function UnifiedSignerShell({
  session,
  fieldValues,
  state,
  error,
  pendingSubmission,
  ui,
  envelopeId,
  token,
  pageCaptureRef,
  onFieldValue,
  onSubmit,
  onDecline,
  onBack,
  onReloadConflict,
  onEnsureDocumentPages,
  docPagesStatus = {},
}: Props) {
  const colors = useThemeColors();
  const doc = session.documents[ui.activeDocIndex];
  const busy = ['compositing', 'uploading', 'awaiting_server', 'autosaving', 'checking_submission'].includes(state);
  const [guideFocus, setGuideFocus] = useState<SignerGuideStop | null>(null);

  const pagesStatus = doc?.documentKey ? docPagesStatus[doc.documentKey] : undefined;

  // Fetch pages when the active tab needs them. Skip errors unless Retry (force).
  useEffect(() => {
    if (!doc?.documentKey || !onEnsureDocumentPages) return;
    if (!runtimeDocNeedsPageImages(doc)) return;
    if (doc.pages.length > 0) return;
    if (pagesStatus === 'error' || pagesStatus === 'loading') return;
    onEnsureDocumentPages(doc.documentKey);
  }, [doc?.documentKey, doc?.pages.length, doc, onEnsureDocumentPages, pagesStatus]);

  const pagesLoading =
    pagesStatus === 'loading' ||
    Boolean(doc && runtimeDocNeedsPageImages(doc) && doc.pages.length === 0 && pagesStatus !== 'error');
  const signatureField = ui.signatureModalFieldKey
    ? findField(session, ui.signatureModalFieldKey)
    : null;
  const signatureTitle = humanFieldLabel(
    signatureField,
    isSignFieldType(signatureField?.type) && String(signatureField?.type).toLowerCase() === 'initials'
      ? 'Add initials'
      : 'Sign here',
  );
  const [dateModal, setDateModal] = useState<{
    fieldKey: string;
    label: string;
    value: Date;
    expandNonce: number;
  } | null>(null);
  const [choiceModal, setChoiceModal] = useState<{
    fieldKey: string;
    label: string;
    options: readonly string[];
    multi: boolean;
  } | null>(null);

  const guideStops = useMemo(
    () => buildSignerGuideStops(session, fieldValues),
    [session, fieldValues],
  );
  const guideAhead = nextSignerGuideStop(guideStops, guideFocus);
  const guideFocusedStillOpen = guideFocus
    ? guideStops.find((s) => s.id === guideFocus.id) ?? null
    : null;
  const guideDestination = guideAhead ?? (
    guideFocusedStillOpen &&
    (guideFocusedStillOpen.docIndex !== ui.activeDocIndex || guideFocusedStillOpen.page !== ui.activePage)
      ? guideFocusedStillOpen
      : null
  );

  const androidDateOpenRef = React.useRef(false);

  const openDateEditor = useCallback(
    (fieldKey: string) => {
      Keyboard.dismiss();
      const field = findField(session, fieldKey);
      const current = parseSignerDateValue(fieldValues[fieldKey]);
      if (Platform.OS === 'android') {
        // Native dialog — guard against re-entry while the picker is already up.
        if (androidDateOpenRef.current) return;
        androidDateOpenRef.current = true;
        DateTimePickerAndroid.open({
          value: current,
          mode: 'date',
          onChange: (event, date) => {
            androidDateOpenRef.current = false;
            if (event.type === 'set' && date) {
              onFieldValue(fieldKey, buildSignerAutoFillDate(date));
            }
          },
        });
        return;
      }
      setDateModal((prev) => ({
        fieldKey,
        label: humanFieldLabel(field, 'Date'),
        value: current,
        expandNonce: (prev?.expandNonce ?? 0) + 1,
      }));
    },
    [session, fieldValues, onFieldValue],
  );

  const openChoiceEditor = useCallback(
    (fieldKey: string, multi: boolean) => {
      const field = findField(session, fieldKey);
      setChoiceModal({
        fieldKey,
        label: humanFieldLabel(field, multi ? 'Choose options' : 'Choose'),
        options: field?.options ?? [],
        multi,
      });
    },
    [session],
  );

  const goToGuideStop = useCallback((stop: SignerGuideStop) => {
    setGuideFocus(stop);
    ui.setActiveDocIndex(stop.docIndex);
    ui.setActivePage(stop.page);
    const targetDoc = session.documents[stop.docIndex];
    if (targetDoc?.documentKey && onEnsureDocumentPages && runtimeDocNeedsPageImages(targetDoc)) {
      onEnsureDocumentPages(targetDoc.documentKey);
    }
    // Defer capture UI so the doc tab + page scroll can paint first.
    requestAnimationFrame(() => {
      if (isSignFieldType(stop.kind)) {
        Keyboard.dismiss();
        ui.setSignatureModalFieldKey(stop.fieldKey);
        return;
      }
      const field = findField(session, stop.fieldKey);
      const type = field?.type || stop.kind;
      if (isDateFieldType(type)) {
        openDateEditor(stop.fieldKey);
        return;
      }
      if (isMultiChoiceFieldType(type)) {
        openChoiceEditor(stop.fieldKey, true);
        return;
      }
      if (isChoiceFieldType(type) || stop.kind === 'dropdown') {
        openChoiceEditor(stop.fieldKey, false);
      }
      // Plain text: stay on the page with focusFieldKey — no overlay that hides the field.
    });
  }, [ui, session, openDateEditor, openChoiceEditor, onEnsureDocumentPages]);

  const handleFieldPress = useCallback((key: string, type: string) => {
    if (isSignFieldType(type)) {
      Keyboard.dismiss();
      ui.setSignatureModalFieldKey(key);
      return;
    }
    if (isDateFieldType(type)) {
      openDateEditor(key);
      return;
    }
    if (isMultiChoiceFieldType(type)) {
      Keyboard.dismiss();
      openChoiceEditor(key, true);
      return;
    }
    if (isChoiceFieldType(type)) {
      Keyboard.dismiss();
      openChoiceEditor(key, false);
    }
  }, [ui, openDateEditor, openChoiceEditor]);

  const handlePrimarySubmit = () => {
    const requiredStops = guideStops.filter((s) => s.required);
    if (requiredStops.length > 0) {
      const focusInRequired =
        guideFocus && requiredStops.some((s) => s.id === guideFocus.id) ? guideFocus : null;
      const stop = nextSignerGuideStop(requiredStops, focusInRequired) ?? requiredStops[0];
      if (stop) {
        goToGuideStop(stop);
        return;
      }
    }
    onSubmit();
  };

  if (state === 'checking_submission') {
    return (
      <View style={[styles.wrap, styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
        <Text style={{ color: colors.textSecondary, marginTop: 12 }}>Checking submission status…</Text>
      </View>
    );
  }

  const showDocTabs = session.documents.length > 1;
  const guideActionName = guideDestination
    ? humanFieldLabel(
        findField(session, guideDestination.fieldKey),
        signerGuideActionLabel(guideDestination.kind),
      )
    : '';
  const guideLabel = guideDestination
    ? `${guideFocus ? 'Next' : 'Start'}: ${guideActionName}${
        guideDestination.page !== ui.activePage || guideDestination.docIndex !== ui.activeDocIndex
          ? ` · page ${guideDestination.page + 1}`
          : ''
      } · ${guideStops.length} left`
    : null;

  // Modals must sit outside KeyboardAvoidingView — nesting RN Modal inside KAV
  // makes the dialog invisible while a focused TextInput still raises the keyboard.
  return (
    <View style={[styles.wrap, { backgroundColor: colors.background }]}>
    <KeyboardAvoidingView
      style={styles.wrap}
      // iOS needs padding; Android already uses softwareKeyboardLayoutMode:"resize"
      // plus Pdf/FormFieldRenderer scroll-above-keyboard — avoid double offset.
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
    >
      {onBack ? (
        <View style={[styles.header, { borderBottomColor: colors.border, backgroundColor: colors.headerBackground }]}>
          <AppBackButton onPress={onBack} style={styles.backBtn} />
          <AppHeaderTitle shrink={false}>
            {truncateAppHeaderTitle(session.envelopeTitle || 'Signature')}
          </AppHeaderTitle>
        </View>
      ) : null}
      <SigningOrderStrip
        position={session.chain?.position}
        total={session.chain?.total}
        isMyTurn={session.isMyTurn}
        peerCount={session.chain?.peers?.length ?? 0}
      />
      {!session.isMyTurn ? (
        <View style={styles.banner}>
          <Text style={{ color: colors.textSecondary, textAlign: 'center', fontSize: 13 }}>
            It is not your turn to sign yet.
          </Text>
        </View>
      ) : null}
      {pendingSubmission && state === 'active' ? (
        <View style={[styles.resumeBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>Previous submit interrupted</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
            Tap Submit to resume from where you left off.
          </Text>
        </View>
      ) : null}
      {error ? (
        <View style={[styles.errorBox, { backgroundColor: '#fef2f2' }]}>
          <Text style={{ color: '#b91c1c', fontSize: 13 }}>{error}</Text>
          {state === 'conflict_409' ? (
            <TouchableOpacity onPress={onReloadConflict}>
              <Text style={{ color: colors.primary, marginTop: 6, fontWeight: '600' }}>Reload</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      {showDocTabs ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.docTabs}>
          {session.documents.map((d, i) => (
            <TouchableOpacity
              key={d.documentKey}
              style={[styles.docTab, i === ui.activeDocIndex && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}
              onPress={() => {
                ui.setActiveDocIndex(i);
                ui.setActivePage(0);
              }}
            >
              <Text
                style={{
                  color: i === ui.activeDocIndex ? colors.primary : colors.textSecondary,
                  fontSize: 13,
                }}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {d.title}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}
      {session.isMyTurn && guideDestination ? (
        <TouchableOpacity
          style={[styles.guideBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          onPress={() => goToGuideStop(guideDestination)}
          accessibilityRole="button"
          accessibilityLabel={guideLabel ?? 'Go to next required field'}
        >
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
            {guideLabel}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
        </TouchableOpacity>
      ) : null}
      {doc ? (
        pagesLoading ? (
          <View style={[styles.centered, { flex: 1, padding: 24 }]}>
            <ActivityIndicator color={colors.primary} />
            <Text style={{ color: colors.textSecondary, marginTop: 12, textAlign: 'center' }}>
              Loading document…
            </Text>
          </View>
        ) : pagesStatus === 'error' && runtimeDocNeedsPageImages(doc) && doc.pages.length === 0 ? (
          <View style={[styles.centered, { flex: 1, padding: 24 }]}>
            <Text style={{ color: colors.textSecondary, textAlign: 'center', marginBottom: 12 }}>
              Couldn’t load this document’s pages.
            </Text>
            <TouchableOpacity
              onPress={() => onEnsureDocumentPages?.(doc.documentKey, { force: true })}
              style={[styles.retryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: '#fff', fontWeight: '600' }}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : doc.sourceType === 'attachment' || !doc.interactive ? (
          <AttachmentDocTab
            document={doc}
            envelopeId={envelopeId}
            token={token}
            isTokenMode={Boolean(token)}
          />
        ) : doc.sourceType === 'form' ? (
          <FormFieldRenderer
            document={doc}
            fieldValues={fieldValues}
            editableKeys={session.editableFieldKeys}
            focusFieldKey={guideFocus?.docIndex === ui.activeDocIndex ? guideFocus?.fieldKey : null}
            onFieldPress={handleFieldPress}
            onTextChange={(k, t) => onFieldValue(k, t)}
            onCheckboxToggle={(k, v) => onFieldValue(k, { checked: v })}
          />
        ) : (
          <PdfFieldRenderer
            document={doc}
            fieldValues={fieldValues}
            editableKeys={session.editableFieldKeys}
            activePage={ui.activePage}
            onPageChange={ui.setActivePage}
            focusFieldKey={guideFocus?.docIndex === ui.activeDocIndex ? guideFocus?.fieldKey : null}
            onFieldPress={handleFieldPress}
            onTextChange={(k, t) => onFieldValue(k, t)}
            onCheckboxToggle={(k, v) => onFieldValue(k, { checked: v })}
            pageCaptureRef={pageCaptureRef}
          />
        )
      ) : null}
      <View style={[styles.footer, { borderColor: colors.border, backgroundColor: colors.card }]}>
        {busy ? (
          <ActivityIndicator color={colors.primary} style={{ marginBottom: 4 }} />
        ) : null}
        {state === 'compositing' || state === 'uploading' || state === 'awaiting_server' || state === 'offline_dirty' ? (
          <Text style={[styles.stateHint, { color: colors.textSecondary }]}>
            {state === 'compositing'
              ? 'Preparing document…'
              : state === 'uploading' || state === 'awaiting_server'
                ? 'Submitting…'
                : 'Saved locally — will sync when online'}
          </Text>
        ) : null}
        <View style={styles.footerRow}>
          <TouchableOpacity
            style={styles.declineBtn}
            disabled={busy || !session.isMyTurn}
            onPress={() =>
              Alert.alert(
                'Decline to sign?',
                'Are you sure you want to decline? This notifies the sender that you are refusing to sign. Use Back instead if you only want to leave and keep a draft.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Yes, decline', style: 'destructive', onPress: onDecline },
                ],
              )
            }
          >
            <Text style={{ color: '#dc2626', fontWeight: '600', fontSize: 14 }}>Decline</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.submitBtn, { backgroundColor: colors.primary, opacity: busy || !session.isMyTurn ? 0.5 : 1 }]}
            disabled={busy || !session.isMyTurn}
            onPress={handlePrimarySubmit}
          >
            <Text style={styles.submitText}>
              {pendingSubmission
                ? 'Resume'
                : guideStops.some((s) => s.required)
                  ? 'Sign'
                  : 'Submit'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
      <SignatureCaptureModal
        visible={!!ui.signatureModalFieldKey}
        expandNonce={ui.signatureModalExpandNonce}
        variant={
          String(signatureField?.type || '').toLowerCase() === 'initials' ? 'initials' : 'signature'
        }
        fieldLabel={signatureTitle}
        onClose={() => ui.setSignatureModalFieldKey(null)}
        onSave={(image) => {
          if (ui.signatureModalFieldKey) {
            onFieldValue(ui.signatureModalFieldKey, { image });
          }
          ui.setSignatureModalFieldKey(null);
        }}
      />
      {dateModal ? (
        <FillDatePickerModal
          key={dateModal.fieldKey}
          visible
          expandNonce={dateModal.expandNonce}
          fieldLabel={humanFieldLabel(findField(session, dateModal.fieldKey), dateModal.label)}
          value={dateModal.value}
          onClose={() => setDateModal(null)}
          onSave={(dateStr) => {
            onFieldValue(dateModal.fieldKey, buildSignerAutoFillDate(parseFillDate(dateStr)));
            setDateModal(null);
          }}
        />
      ) : null}
      {choiceModal ? (
        <SignerChoiceModal
          visible
          fieldLabel={choiceModal.label}
          options={choiceModal.options}
          multi={choiceModal.multi}
          value={fieldValues[choiceModal.fieldKey]}
          onClose={() => setChoiceModal(null)}
          onSave={(next) => {
            onFieldValue(
              choiceModal.fieldKey,
              Array.isArray(next) ? next.join(', ') : next,
            );
            setChoiceModal(null);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  backBtn: { padding: 2 },
  centered: { alignItems: 'center', justifyContent: 'center' },
  banner: { paddingHorizontal: 12, paddingVertical: 6 },
  resumeBox: { marginHorizontal: 10, marginVertical: 6, padding: 10, borderRadius: 8, borderWidth: 1 },
  errorBox: { marginHorizontal: 10, marginVertical: 6, padding: 10, borderRadius: 8 },
  docTabs: { maxHeight: 36, paddingHorizontal: 8 },
  docTab: { paddingHorizontal: 10, paddingVertical: 6, maxWidth: 140 },
  guideBtn: {
    marginHorizontal: 8,
    marginBottom: 4,
    marginTop: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footer: { paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  declineBtn: { paddingVertical: 8, paddingHorizontal: 4 },
  submitBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },
  submitText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  stateHint: { fontSize: 12, textAlign: 'center', marginBottom: 4 },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
});
