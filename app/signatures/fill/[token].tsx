/**
 * Plain fill session — complete a shared fillable document, including IRS forms.
 */

import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../context/auth';
import { useThemeColors } from '../../../hooks/useThemeColors';
import {
  submitFilledDocument,
  waitForFillDocument,
  type FillDocumentResponse,
} from '../../../services/fillApi';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import FillCaptureHost, {
  type FillCaptureHostHandle,
} from '../../../components/signatures/fill/FillCaptureHost';
import FillRecipientCanvas from '../../../components/signatures/fill/FillRecipientCanvas';
import FillDatePickerModal from '../../../components/signatures/FillDatePickerModal';
import SignatureCaptureModal from '../../../components/signatures/SignatureCaptureModal';
import { truncateAppHeaderTitle } from '../../../utils/chatTitleDisplay';
import { isValidEmail } from '../../../utils/emailValidation';
import { formatFillDate, parseFillDate } from '../../../utils/fillDate';
import {
  normalizeFillFields,
  valuesFromTemplateFieldDefaults,
} from '../../../utils/fillFieldDefaults';
import { applyValueToMatchingFields } from '../../../utils/fillFieldSync';
import { buildTemplateFieldValues, validateRequiredFillFields } from '../../../utils/fillSubmit';
import type { WizardField } from '../../../types/signature';

export default function FillSessionScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { user } = useAuth();
  const { token: tokenParam } = useLocalSearchParams<{ token: string | string[] }>();
  const token = Array.isArray(tokenParam) ? String(tokenParam[0] ?? '') : String(tokenParam ?? '');
  const captureHostRef = useRef<FillCaptureHostHandle>(null);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<FillDocumentResponse | null>(null);
  const [fields, setFields] = useState<WizardField[]>([]);
  const [fieldValues, setFieldValues] = useState<Record<string, unknown>>({});
  const [pageDimensions, setPageDimensions] = useState<Record<number, { w: number; h: number }>>({});
  const [currentPage, setCurrentPage] = useState(0);
  const [filledByName, setFilledByName] = useState('');
  const [filledByEmail, setFilledByEmail] = useState('');
  const [signatureModal, setSignatureModal] = useState<{
    fieldId: string;
    label: string;
    variant: 'signature' | 'initials';
  } | null>(null);
  const [datePickerModal, setDatePickerModal] = useState<{
    fieldId: string;
    label: string;
    value: Date;
  } | null>(null);

  const load = useCallback(async () => {
    if (!token) {
      setError('Missing fill link');
      setLoading(false);
      return;
    }
    setLoading(true);
    setConverting(false);
    setError(null);
    try {
      const data = await waitForFillDocument(token, undefined, {
        onConverting: () => setConverting(true),
      });
      const nextFields = normalizeFillFields(data.json_fields);
      setDoc(data);
      setFields(nextFields);
      setFieldValues(valuesFromTemplateFieldDefaults(nextFields));
      setCurrentPage(0);
      const prefillName =
        (typeof data.filled_by_name_prefill === 'string' && data.filled_by_name_prefill.trim()) ||
        user?.name?.trim() ||
        [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() ||
        '';
      const prefillEmail =
        (typeof data.filled_by_email_prefill === 'string' && data.filled_by_email_prefill.trim()) ||
        user?.email?.trim() ||
        '';
      setFilledByName(prefillName);
      setFilledByEmail(prefillEmail);
      setConverting(false);
    } catch (e: unknown) {
      setConverting(false);
      setError(e instanceof Error ? e.message : 'Could not load document');
    } finally {
      setLoading(false);
    }
  }, [token, user?.email, user?.first_name, user?.last_name, user?.name]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFieldValueChange = useCallback((fieldId: string, value: unknown) => {
    setFieldValues((prev) => applyValueToMatchingFields(fields, fieldId, value, prev));
  }, [fields]);

  const handleSignatureRequest = useCallback(
    (fieldId: string, label: string) => {
      const field = fields.find((item) => item.id === fieldId);
      setSignatureModal({
        fieldId,
        label,
        variant: field?.type === 'initials' ? 'initials' : 'signature',
      });
    },
    [fields],
  );

  const handleDateFieldPress = useCallback(
    (fieldId: string, currentValue?: string) => {
      const initial = parseFillDate(currentValue);
      if (Platform.OS === 'android') {
        DateTimePickerAndroid.open({
          value: initial,
          mode: 'date',
          onChange: (event, date) => {
            if (event.type === 'set' && date) {
              handleFieldValueChange(fieldId, formatFillDate(date));
            }
          },
        });
        return;
      }
      const field = fields.find((item) => item.id === fieldId);
      setDatePickerModal({
        fieldId,
        label: field?.label || 'Date',
        value: initial,
      });
    },
    [fields, handleFieldValueChange],
  );

  const handlePageDimensions = useCallback((page: number, dim: { w: number; h: number }) => {
    setPageDimensions((prev) => {
      if (prev[page]?.w === dim.w && prev[page]?.h === dim.h) return prev;
      return { ...prev, [page]: dim };
    });
  }, []);

  const readOnly = doc?.link_type === 'view';

  const handleSubmit = useCallback(async () => {
    if (!token || !doc || readOnly) return;
    const validationError = validateRequiredFillFields(fields, fieldValues);
    if (validationError) {
      Alert.alert('Incomplete document', validationError);
      return;
    }
    const nameTrim = filledByName.trim();
    if (!nameTrim) {
      Alert.alert('Name required', 'Please enter your name.');
      return;
    }
    const emailTrim = filledByEmail.trim();
    if (emailTrim && !isValidEmail(emailTrim)) {
      Alert.alert('Invalid email', 'Enter a valid email address (e.g. name@example.com)');
      return;
    }

    setSubmitting(true);
    try {
      const captureHost = captureHostRef.current;
      if (!captureHost) throw new Error('Could not prepare document preview');
      const pageImages = await captureHost.captureAllPages();
      if (!pageImages.some(Boolean)) throw new Error('Could not capture document pages');

      const res = await submitFilledDocument({
        token,
        page_images: pageImages.filter(Boolean),
        template_field_values: buildTemplateFieldValues(fields, fieldValues),
        filled_by_name: nameTrim,
        filled_by_email: emailTrim || undefined,
        annotation_json: [],
        submission_id: doc.submission_id,
      });
      if (!res.success && !res.filled_file_id && !res.submission_id) {
        throw new Error(res.message || 'Submission failed');
      }
      Alert.alert('Document submitted', 'Your completed form was sent.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e: unknown) {
      Alert.alert('Could not submit document', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setSubmitting(false);
    }
  }, [doc, fieldValues, fields, filledByEmail, filledByName, readOnly, router, token]);

  const pageImages = useMemo(() => doc?.page_images ?? [], [doc?.page_images]);

  if (loading) {
    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ color: colors.textSecondary, marginTop: 12, textAlign: 'center', paddingHorizontal: 24 }}>
          {converting
            ? 'Preparing document… this can take a bit longer the first time.'
            : 'Loading document…'}
        </Text>
      </SafeAreaView>
    );
  }

  if (error || !doc) {
    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: colors.background }]}>
        <Text style={{ color: colors.error ?? '#EF4444', textAlign: 'center', paddingHorizontal: 24 }}>
          {error ?? 'Document not found'}
        </Text>
        <TouchableOpacity onPress={() => void load()} style={{ marginTop: 16 }}>
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Retry</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 12 }}>
          <Text style={{ color: colors.textSecondary }}>Go back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.headerBackground }]}>
        <AppBackButton />
        <View style={{ flex: 1 }}>
          <AppHeaderTitle shrink={false}>
            {truncateAppHeaderTitle(doc.template_name || 'Document')}
          </AppHeaderTitle>
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {readOnly ? 'View only' : 'Fill mode'}
          </Text>
        </View>
        {!readOnly ? (
          <FeedbackTouchable
            onPress={() => void handleSubmit()}
            disabled={submitting}
            loading={submitting}
            spinnerColor={colors.primary}
          >
            <Text style={{ color: colors.primary, fontWeight: '700' }}>Submit</Text>
          </FeedbackTouchable>
        ) : null}
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FillRecipientCanvas
          pageImages={pageImages}
          fields={fields}
          fieldValues={fieldValues}
          currentPage={currentPage}
          readOnly={readOnly}
          onPageChange={setCurrentPage}
          onPageDimensions={handlePageDimensions}
          onFieldValueChange={handleFieldValueChange}
          onSignatureRequest={handleSignatureRequest}
          onDateFieldPress={handleDateFieldPress}
        />

        {!readOnly ? (
          <View style={[styles.respondent, { borderTopColor: colors.border, backgroundColor: colors.background }]}>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              placeholder="Your name"
              placeholderTextColor={colors.textSecondary}
              value={filledByName}
              onChangeText={setFilledByName}
            />
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              placeholder="Your email (optional)"
              placeholderTextColor={colors.textSecondary}
              value={filledByEmail}
              onChangeText={setFilledByEmail}
              autoCapitalize="none"
              keyboardType="email-address"
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>

      {datePickerModal ? (
        <FillDatePickerModal
          visible
          fieldLabel={datePickerModal.label}
          value={datePickerModal.value}
          onClose={() => setDatePickerModal(null)}
          onSave={(dateStr) => {
            handleFieldValueChange(datePickerModal.fieldId, dateStr);
            setDatePickerModal(null);
          }}
        />
      ) : null}
      {signatureModal ? (
        <SignatureCaptureModal
          visible
          variant={signatureModal.variant}
          fieldLabel={signatureModal.label}
          onClose={() => setSignatureModal(null)}
          onSave={(uri) => {
            handleFieldValueChange(signatureModal.fieldId, { image: uri });
            setSignatureModal(null);
          }}
        />
      ) : null}
      <FillCaptureHost
        ref={captureHostRef}
        pageImages={pageImages}
        pageDimensions={pageDimensions}
        fields={fields}
        fieldValues={fieldValues}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  respondent: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
  },
});
