import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Animated,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import { Colors } from '../../constants/Colors';
import { API_BASE_URL } from '../../constants/Config';
import { useThemeColors } from '../../hooks/useThemeColors';
import { navigateTabsThenDefaultHome, resolveDefaultHomeWebPath } from '../../utils/defaultHomePath';
import { useAuth } from '../context/auth';
import deviceSecurityService from '../../services/deviceSecurity';


interface OtpVerificationParams {
  username: string;
  method: 'sms' | 'email';
  identifier: string;
  expiresIn: string;
  userEmail?: string;
  userPhone?: string;
  preferredAuthMethod?: 'email' | 'phone';
  tempPassword?: string;
  rememberDevice?: string;
}

function buildUserDataFromMobileLoginUser(
  user: Record<string, unknown> | null | undefined,
  fallbackEmail: string,
  fallbackUsername: string
): { id: string; name: string; email: string } | null {
  if (!user) return null;
  const id =
    user.id != null ? String(user.id) : user.user_id != null ? String(user.user_id) : '';
  if (!id) return null;
  const first = typeof user.first_name === 'string' ? user.first_name : '';
  const last = typeof user.last_name === 'string' ? user.last_name : '';
  const fn = typeof user.firstName === 'string' ? user.firstName : '';
  const ln = typeof user.lastName === 'string' ? user.lastName : '';
  const combined = [first, last].filter(Boolean).join(' ').trim();
  const combinedCamel = [fn, ln].filter(Boolean).join(' ').trim();
  const name =
    (typeof user.name === 'string' && user.name) ||
    combined ||
    combinedCamel ||
    (typeof user.username === 'string' && user.username) ||
    fallbackUsername;
  const email = (typeof user.email === 'string' && user.email) || fallbackEmail || '';
  return { id, name, email };
}

function buildUserDataFromAuthCheckData(
  data: Record<string, unknown> | null | undefined,
  fallbackEmail: string
): { id: string; name: string; email: string } | null {
  if (!data || data.id == null) return null;
  const name =
    (typeof data.name === 'string' && data.name) ||
    (typeof data.username === 'string' && data.username) ||
    '';
  const email = (typeof data.email === 'string' && data.email) || fallbackEmail || '';
  return { id: String(data.id), name, email };
}

const OTP_LENGTH = 6;

function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return domain ? `${name.slice(0, 2)}***@${domain}` : 'your email address';
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `your phone ending in ${digits.slice(-4)}` : 'your phone number';
}

export default function OtpVerificationScreen() {
  const router = useRouter();
  const palette = useThemeColors();
  const params = useLocalSearchParams<OtpVerificationParams>();
  const { setUserFromExternal } = useAuth();

  const continueToMainApp = async (loginUser?: unknown) => {
    Keyboard.dismiss();
    try {
      const webPath = await resolveDefaultHomeWebPath(loginUser);
      navigateTabsThenDefaultHome(router, webPath);
    } catch (err) {
      console.warn('OTP: navigation error, using replace fallback:', err);
      try {
        router.replace('/(tabs)');
      } catch (e2) {
        console.error('OTP: replace fallback also failed:', e2);
      }
    }
  };

  const [otpValue, setOtpValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [timeLeft, setTimeLeft] = useState(parseInt(params.expiresIn || '600'));
  const [isResending, setIsResending] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [trustDevice, setTrustDevice] = useState(
    params.rememberDevice === 'true' || params.rememberDevice === true
  );

  const hiddenInputRef = useRef<TextInput>(null);
  const cursorAnim = useRef(new Animated.Value(1)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;
  const needsKeyboardRestoreRef = useRef(false);
  const verifyInFlightRef = useRef(false);

  // Blinking cursor animation
  useEffect(() => {
    const blink = Animated.loop(
      Animated.sequence([
        Animated.timing(cursorAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
        Animated.timing(cursorAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
      ])
    );
    blink.start();
    return () => blink.stop();
  }, [cursorAnim]);

  // Shake animation for errors
  const triggerShake = useCallback(() => {
    shakeAnim.setValue(0);
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 8, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -8, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 6, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -6, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
    ]).start();
  }, [shakeAnim]);

  /**
   * Open / restore the soft keyboard.
   * On Android, dismissing the keypad often leaves the TextInput focused, so a
   * plain focus() is a no-op — blur first, then focus again.
   */
  const focusInput = useCallback((opts?: { force?: boolean }) => {
    if (isLoading && !opts?.force) return;
    const input = hiddenInputRef.current;
    if (!input) return;

    const reopen = () => {
      hiddenInputRef.current?.focus();
    };

    if (typeof input.isFocused === 'function' && input.isFocused()) {
      // Already open: blurring here would close and reopen the keyboard.
      if (Keyboard.isVisible()) return;
      input.blur();
      requestAnimationFrame(() => {
        setTimeout(reopen, Platform.OS === 'android' ? 40 : 16);
      });
      return;
    }
    reopen();
  }, [isLoading]);

  // Auto-focus on mount (retry once — first attempt can miss after navigation)
  useEffect(() => {
    const open = () => {
      const input = hiddenInputRef.current;
      if (!input) return;
      if (typeof input.isFocused === 'function' && input.isFocused()) {
        if (Keyboard.isVisible()) return;
        input.blur();
        setTimeout(() => hiddenInputRef.current?.focus(), Platform.OS === 'android' ? 40 : 16);
      } else {
        input.focus();
      }
    };
    const t1 = setTimeout(open, 200);
    const t2 = setTimeout(open, 800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  // After verify finishes, restore keyboard if we asked for it while loading.
  useEffect(() => {
    if (isLoading || !needsKeyboardRestoreRef.current) return;
    needsKeyboardRestoreRef.current = false;
    const t = setTimeout(() => focusInput({ force: true }), 60);
    return () => clearTimeout(t);
  }, [isLoading, focusInput]);

  // If the user dismisses the keypad while the field stays focused, keep UI in sync.
  useEffect(() => {
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setIsFocused((focused) => {
          if (focused && hiddenInputRef.current && !hiddenInputRef.current.isFocused?.()) {
            return false;
          }
          return focused;
        });
      },
    );
    return () => hide.remove();
  }, []);

  // Countdown timer
  useEffect(() => {
    if (timeLeft <= 0) return;
    const timer = setInterval(() => setTimeLeft(prev => prev - 1), 1000);
    return () => clearInterval(timer);
  }, [timeLeft]);

  const handleOtpChange = (text: string) => {
    if (verifyInFlightRef.current) return;
    const code = text.replace(/[^A-Za-z0-9]/g, '').slice(0, OTP_LENGTH);
    setOtpValue(code);
    setError('');
    if (code.length === OTP_LENGTH) {
      handleVerifyOtp(code);
    }
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleVerifyOtp = async (code?: string) => {
    // Autofill can report the same code twice before isLoading has re-rendered.
    if (verifyInFlightRef.current) return;
    const finalCode = code ?? otpValue;

    if (finalCode.length !== OTP_LENGTH) {
      setError('Please enter the complete 6-character code');
      return;
    }

    verifyInFlightRef.current = true;
    try {
      setError('');
      setIsLoading(true);

      const preferredMethod = params.preferredAuthMethod || (params.method === 'sms' ? 'phone' : 'email');
      const email = params.userEmail || '';
      const phoneNumber = params.userPhone || '';

      let requestBody: Record<string, string>;
      if (preferredMethod === 'phone' && phoneNumber) {
        requestBody = { phoneNumber, otpCode: finalCode };
      } else if (email) {
        requestBody = { email, otpCode: finalCode };
      } else {
        requestBody = { username: params.username, otpCode: finalCode };
      }

      const response = await fetch(`${API_BASE_URL}/api/v1/mobile/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        // Path A: verify-otp returns JWT + user directly
        if (data.token && data.user) {
          const userData = buildUserDataFromMobileLoginUser(
            data.user as Record<string, unknown>,
            params.userEmail || '',
            params.username || ''
          );
          if (userData?.id) {
            const { secureStorage } = await import('../../utils/storage');
            await secureStorage.setItem('auth_token', data.token);
            await secureStorage.setItem('user', JSON.stringify(userData));
            if (data.deviceToken) {
              await secureStorage.setItem('device_token', data.deviceToken);
            }
            await setUserFromExternal(userData, data.token);
            void continueToMainApp(data.user);
            return;
          }
        }

        // Path B: complete login via POST /login with otpVerified: true
        const completeLoginWithOtpVerified = async (): Promise<boolean> => {
          if (!params.username || !params.tempPassword) return false;

          let deviceInfo: Record<string, unknown> | undefined;
          try {
            const fingerprint = await deviceSecurityService.getDeviceFingerprint();
            deviceInfo = {
              fingerprint,
              rememberDevice: trustDevice,
            };
          } catch {
            deviceInfo = { rememberDevice: trustDevice };
          }

          const loginResponse = await fetch(`${API_BASE_URL}/api/v1/mobile/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              username: params.username,
              password: params.tempPassword,
              otpVerified: true,
              rememberDevice: trustDevice,
              deviceInfo,
            }),
          });

          const loginData = await loginResponse.json();

          if (!loginResponse.ok || !loginData.success) return false;
          if (loginData.requires2FA) return false;
          if (!loginData.token || typeof loginData.token !== 'string') return false;

          let userData = buildUserDataFromMobileLoginUser(
            loginData.user as Record<string, unknown> | undefined,
            params.userEmail || '',
            params.username || ''
          );

          if (!userData?.id) {
            try {
              const authCheckResponse = await fetch(`${API_BASE_URL}/api/v1/mobile/auth-check`, {
                method: 'GET',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${loginData.token}`,
                },
              });
              if (authCheckResponse.ok) {
                const authData = await authCheckResponse.json();
                const payload = authData.data || authData.user;
                userData = buildUserDataFromAuthCheckData(
                  payload as Record<string, unknown>,
                  params.userEmail || ''
                );
              }
            } catch (authErr) {
              console.error('auth-check fallback after login:', authErr);
            }
          }

          if (!userData?.id) return false;

          const { secureStorage } = await import('../../utils/storage');
          await secureStorage.setItem('auth_token', loginData.token);
          await secureStorage.setItem('user', JSON.stringify(userData));
          if (loginData.deviceToken) {
            await secureStorage.setItem('device_token', loginData.deviceToken);
          }

          // Update React auth state immediately without a network round-trip.
          // refreshSession() (calls checkAuth) is skipped here: a transient network failure
          // cannot nuke the freshly-written JWT when we use setUserFromExternal directly.
          await setUserFromExternal(userData, loginData.token);
          await deviceSecurityService.setLastLoginData({
            timestamp: new Date().toISOString(),
            authMethod: 'password',
          });
          void continueToMainApp(loginData.user);
          return true;
        };

        try {
          const loginOk = await completeLoginWithOtpVerified();
          if (loginOk) return;
        } catch (loginError) {
          console.error('Error completing login after OTP:', loginError);
        }

        setError('Verification successful but could not complete login. Please sign in again.');
        setTimeout(() => router.replace('/(auth)/sign-in'), 2000);
      } else {
        setError(data.message || 'Incorrect code. Please try again.');
        setOtpValue('');
        triggerShake();
        // Reopen the keyboard after finally if the user had dismissed it.
        needsKeyboardRestoreRef.current = true;
      }
    } catch (err) {
      setError('Network error. Please try again.');
      console.error('OTP verification error:', err);
      needsKeyboardRestoreRef.current = true;
    } finally {
      verifyInFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    try {
      setIsResending(true);
      setError('');

      const preferredMethod = params.preferredAuthMethod || (params.method === 'sms' ? 'phone' : 'email');
      const email = params.userEmail || '';
      const phoneNumber = params.userPhone || '';

      let requestBody: Record<string, string>;
      if (preferredMethod === 'phone' && phoneNumber) {
        requestBody = { phoneNumber };
      } else if (email) {
        requestBody = { email };
      } else {
        requestBody = { username: params.username };
      }

      const response = await fetch(`${API_BASE_URL}/api/v1/mobile/auth/resend-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setTimeLeft(600);
        setOtpValue('');
        needsKeyboardRestoreRef.current = true;
        // isResending clears in finally; restore keyboard after that tick.
        setTimeout(() => focusInput({ force: true }), 80);
      } else {
        setError(data.message || 'Failed to resend code');
      }
    } catch (err) {
      setError('Failed to resend code. Please try again.');
      console.error('Resend OTP error:', err);
    } finally {
      setIsResending(false);
    }
  };

  const getMethodIcon = () => (params.method === 'sms' ? 'phone-portrait' : 'mail');
  const destination =
    params.method === 'sms' ? maskPhone(params.userPhone || '') : maskEmail(params.userEmail || '');

  const activeIndex = Math.min(otpValue.length, OTP_LENGTH - 1);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <SafeAreaView style={styles.content} edges={['top']}>
        {/* Anchored to the top: a centred layout jumps whenever the keyboard changes height. */}
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.iconWrapper}>
            <Ionicons name={getMethodIcon()} size={32} color={Colors.primary} />
          </View>

          <Text style={styles.title}>Enter Verification Code</Text>
          <Text style={styles.subtitle}>
            We sent a 6-character code to{' '}
            <Text style={styles.destination}>{destination}</Text>
          </Text>

          {/* Hidden real input that captures all keyboard/autofill input */}
          <TextInput
            ref={hiddenInputRef}
            value={otpValue}
            onChangeText={handleOtpChange}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            keyboardType={Platform.OS === 'ios' ? 'default' : 'visible-password'}
            autoCapitalize="characters"
            autoCorrect={false}
            spellCheck={false}
            maxLength={OTP_LENGTH}
            textContentType="oneTimeCode"
            autoComplete={Platform.OS === 'android'
              ? (params.method === 'sms' ? 'sms-otp' : 'one-time-code')
              : undefined}
            importantForAutofill="yes"
            // Stays editable while verifying: turning it off closes the keyboard and makes
            // the screen jump. handleOtpChange ignores input during that time.
            showSoftInputOnFocus
            style={styles.hiddenInput}
            caretHidden
            // Allow programmatic focus; taps go through the Pressable overlay.
            accessible={false}
          />

          {/* Visual digit boxes — tap restores keyboard even after manual dismiss */}
          <Pressable onPress={() => focusInput()}>
            <Animated.View style={[styles.otpContainer, { transform: [{ translateX: shakeAnim }] }]}>
              {Array.from({ length: OTP_LENGTH }).map((_, i) => {
                const digit = otpValue[i];
                const isActive = isFocused && i === activeIndex && !isLoading;
                const isFilled = !!digit;

                return (
                  <View
                    key={i}
                    style={[
                      styles.otpBox,
                      isFilled && styles.otpBoxFilled,
                      isActive && styles.otpBoxActive,
                      !!error && styles.otpBoxError,
                    ]}
                  >
                    {digit ? (
                      <Text style={styles.otpDigit}>{digit}</Text>
                    ) : isActive ? (
                      <Animated.View style={[styles.cursor, { opacity: cursorAnim }]} />
                    ) : null}
                  </View>
                );
              })}
            </Animated.View>
          </Pressable>

          {/* Fixed-height line so an error never moves the boxes or buttons. */}
          <View style={styles.statusLine}>
            {error ? (
              <Text style={styles.errorText} accessibilityLiveRegion="polite">{error}</Text>
            ) : timeLeft > 0 ? (
              <Text style={styles.timerText}>Code expires in {formatTime(timeLeft)}</Text>
            ) : (
              <Text style={styles.errorText}>This code has expired. Request a new one.</Text>
            )}
          </View>

          {/* Trust This Device */}
          <View style={styles.trustDeviceContainer}>
            <Switch
              value={trustDevice}
              onValueChange={setTrustDevice}
              trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
              thumbColor={palette.switchThumbAndroid(trustDevice)}
              ios_backgroundColor={palette.switchTrackOff}
              style={styles.trustDeviceSwitch}
            />
            <Text style={styles.trustDeviceLabel}>Trust this device for 60 days</Text>
          </View>

          <FeedbackTouchable
            style={[
              styles.verifyButton,
              (isLoading || otpValue.length < OTP_LENGTH) && styles.buttonDisabled,
            ]}
            onPress={() => handleVerifyOtp()}
            disabled={isLoading || otpValue.length < OTP_LENGTH}
            loading={isLoading}
            spinnerColor="#fff"
          >
            <Text style={styles.verifyButtonText}>Verify Code</Text>
          </FeedbackTouchable>

          <View style={styles.resendContainer}>
            <Text style={styles.resendText}>Didn&apos;t receive the code? </Text>
            <FeedbackTouchable
              onPress={handleResendOtp}
              disabled={isResending || timeLeft > 540}
              loading={isResending}
              spinnerColor={Colors.primary}
            >
              <Text style={[styles.resendLink, timeLeft > 540 && styles.resendLinkDisabled]}>
                Resend Code
              </Text>
            </FeedbackTouchable>
          </View>

          <TouchableOpacity
            style={styles.backToLoginButton}
            onPress={() => router.replace('/(auth)')}
          >
            <Text style={styles.backToLoginText}>Back to Login</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 32,
    paddingBottom: 32,
  },
  iconWrapper: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#eff6ff',
    alignSelf: 'center',
    marginBottom: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    textAlign: 'center',
    color: Colors.text,
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 16,
    textAlign: 'center',
    color: '#4b5563',
    marginBottom: 24,
  },
  destination: {
    fontWeight: '600',
    color: Colors.text,
  },
  statusLine: {
    minHeight: 40,
    marginBottom: 12,
  },
  errorText: {
    color: '#b91c1c',
    textAlign: 'center',
    fontSize: 14,
  },
  hiddenInput: {
    position: 'absolute',
    // Keep tiny + non-interactive; Pressable owns taps. Use near-zero opacity —
    // fully transparent inputs sometimes fail to open the soft keyboard on Android.
    width: 1,
    height: 1,
    opacity: 0.01,
    pointerEvents: 'none',
  },
  otpContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: 12,
  },
  otpBox: {
    flex: 1,
    maxWidth: 52,
    height: 56,
    marginHorizontal: 4,
    borderWidth: 2,
    borderColor: '#d1d5db',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  otpBoxFilled: {
    borderColor: Colors.primary,
    backgroundColor: '#eff6ff',
  },
  otpBoxActive: {
    borderColor: Colors.primary,
    backgroundColor: '#fff',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  otpBoxError: {
    borderColor: '#ef4444',
    backgroundColor: '#fef2f2',
  },
  otpDigit: {
    fontSize: 24,
    fontWeight: '800',
    color: Colors.text,
  },
  cursor: {
    width: 2,
    height: 24,
    backgroundColor: Colors.primary,
    borderRadius: 1,
  },
  timerText: {
    textAlign: 'center',
    color: '#4b5563',
    fontSize: 14,
  },
  trustDeviceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
    paddingHorizontal: 20,
  },
  trustDeviceSwitch: {
    marginRight: 12,
  },
  trustDeviceLabel: {
    fontSize: 16,
    color: Colors.text,
    flex: 1,
  },
  verifyButton: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    height: 50,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  verifyButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  resendContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  resendText: {
    color: '#666',
    fontSize: 14,
  },
  resendLink: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  resendLinkDisabled: {
    color: '#ccc',
  },
  backToLoginButton: {
    alignItems: 'center',
    padding: 10,
  },
  backToLoginText: {
    color: '#666',
    fontSize: 14,
  },
});
