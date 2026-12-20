import React, { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import {
  api,
  cleanHostAndPort,
  extractApiErrorMessage,
  setAuthToken,
  setServerHost,
} from "../services/api";
import { mobileSocket } from "../services/socket";
import { UserProfile, UserRole } from "../types";

type AuthMode = "login" | "register";
type RegisterRole = "waiter" | "chef";

const REGISTER_ROLES: { value: RegisterRole; label: string }[] = [
  { value: "waiter", label: "Waiter" },
  { value: "chef", label: "Chef" },
];

interface AuthResult {
  user: UserProfile;
  accessToken: string;
  refreshToken: string;
}

interface AuthScreenProps {
  serverIp: string;
  onChangeServerIp: (value: string) => void;
  onAuthSuccess: (result: AuthResult) => void | Promise<void>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  serverIp,
  onChangeServerIp,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<AuthMode>("login");
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [lastWifiIp, setLastWifiIp] = useState(() => {
    const initialHost = cleanHostAndPort(serverIp, 8000).host;
    return initialHost && initialHost !== "10.0.2.2" && initialHost !== "localhost" && initialHost !== "127.0.0.1"
      ? serverIp
      : "192.168.1.44";
  });
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Login form state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register form state
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [roleName, setRoleName] = useState<RegisterRole>("waiter");
  const [regPassword, setRegPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [highlightUnmetRules, setHighlightUnmetRules] = useState(false);

  const passwordChecks = useMemo(
    () => ({
      length: regPassword.length >= 8,
      uppercase: /[A-Z]/.test(regPassword),
      lowercase: /[a-z]/.test(regPassword),
      number: /[0-9]/.test(regPassword),
    }),
    [regPassword]
  );

  const allPasswordRulesMet =
    passwordChecks.length &&
    passwordChecks.uppercase &&
    passwordChecks.lowercase &&
    passwordChecks.number;

  const passwordsMatch = confirmPassword.length > 0 && regPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && regPassword !== confirmPassword;

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrorMessage("");
    setHighlightUnmetRules(false);
  };

  const applyServerHost = () => {
    const parsed = cleanHostAndPort(serverIp, 8000);
    setServerHost(parsed.host, parsed.port);
    return parsed;
  };

  const completeAuth = async (
    resData: any,
    parsedHost: { host: string; port: number },
    resolvedEmail: string
  ) => {
    if (!resData || typeof resData !== "object" || !resData.access_token || !resData.user_id || !resData.role) {
      throw new Error(
        `Unexpected response from http://${parsedHost.host}:${parsedHost.port}. Verify the backend API server is running on port ${parsedHost.port}.`
      );
    }
    const user: UserProfile = {
      id: resData.user_id,
      username: resData.username || resolvedEmail,
      email: resolvedEmail || `${resData.username}@smarthotelsystem.com`,
      full_name: resData.full_name || resData.username || "Staff Member",
      role: resData.role as UserRole,
    };
    setAuthToken(resData.access_token);
    mobileSocket.connect(`${parsedHost.host}:${parsedHost.port}`, resData.access_token);
    await onAuthSuccess({
      user,
      accessToken: resData.access_token,
      refreshToken: resData.refresh_token || "",
    });
  };

  const handleLogin = async () => {
    setErrorMessage("");
    const trimmedEmail = loginEmail.trim();
    if (!trimmedEmail) {
      setErrorMessage("Please enter your email address.");
      return;
    }
    if (!loginPassword) {
      setErrorMessage("Please enter your password.");
      return;
    }

    setLoading(true);
    const parsed = applyServerHost();
    try {
      const res = await api.post("/auth/login", {
        username_or_email: trimmedEmail,
        password: loginPassword,
      });
      await completeAuth(res.data, parsed, trimmedEmail);
    } catch (err: any) {
      setErrorMessage(
        extractApiErrorMessage(err, parsed.host, parsed.port, "Invalid credentials.")
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    setErrorMessage("");
    const cleanName = fullName.trim();
    const cleanUsername = username.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (cleanName.length < 2) {
      setErrorMessage("Please enter your full name (at least 2 characters).");
      return;
    }
    if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(cleanUsername)) {
      setErrorMessage(
        "Username must be 3-50 characters and contain only letters, numbers, '.', '-', or '_'."
      );
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }
    if (!allPasswordRulesMet) {
      setHighlightUnmetRules(true);
      setErrorMessage(
        "Password must meet all 4 requirements: 8+ chars, Uppercase, Lowercase, and Number."
      );
      return;
    }
    if (regPassword !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setLoading(true);
    const parsed = applyServerHost();
    try {
      const res = await api.post("/auth/register", {
        full_name: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        phone: cleanPhone || null,
        role_name: roleName,
        password: regPassword,
      });
      await completeAuth(res.data, parsed, cleanEmail);
    } catch (err: any) {
      setErrorMessage(
        extractApiErrorMessage(
          err,
          parsed.host,
          parsed.port,
          "Registration failed. Please check your details."
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const renderRule = (met: boolean, label: string) => {
    const isError = !met && highlightUnmetRules;
    return (
      <View style={styles.ruleItem}>
        <Text
          style={[
            styles.ruleCheck,
            met && styles.ruleMet,
            isError && styles.ruleError,
          ]}
        >
          ✓
        </Text>
        <Text
          style={[
            styles.ruleText,
            met && styles.ruleMet,
            isError && styles.ruleError,
          ]}
        >
          {label}
        </Text>
      </View>
    );
  };

  const parsedServer = cleanHostAndPort(serverIp, 8000);
  const isEmulator = parsedServer.host === "10.0.2.2";
  const isLocalhost = parsedServer.host === "localhost" || parsedServer.host === "127.0.0.1";
  const isWifi = Boolean(parsedServer.host) && !isEmulator && !isLocalhost;

  const handleServerIpInput = (value: string) => {
    onChangeServerIp(value);
    if (errorMessage) setErrorMessage("");
    const nextHost = cleanHostAndPort(value, 8000).host;
    if (nextHost && nextHost !== "10.0.2.2" && nextHost !== "localhost" && nextHost !== "127.0.0.1") {
      setLastWifiIp(value);
    }
  };

  const serverPresets = [
    {
      key: "emulator",
      label: "📱 Emulator",
      active: isEmulator,
      onPress: () => onChangeServerIp("10.0.2.2"),
    },
    {
      key: "wifi",
      label: "📶 Wi-Fi",
      active: isWifi,
      onPress: () => {
        if (!isWifi) onChangeServerIp(lastWifiIp);
      },
    },
    {
      key: "localhost",
      label: "💻 Localhost",
      active: isLocalhost,
      onPress: () => onChangeServerIp("localhost"),
    },
  ];

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView
        style={{ flex: 1, width: "100%" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.card, mode === "register" && styles.cardWide]}>
            <View style={styles.brand}>
              <View style={styles.logoBox}>
                <View style={styles.bellStem} />
                <View style={styles.bellDome} />
                <View style={styles.bellBase} />
              </View>
              <Text style={styles.title}>
                {mode === "login" ? "Welcome Back" : "Create an Account"}
              </Text>
              <Text style={styles.subtitle}>
                {mode === "login"
                  ? "Login to manage table orders and kitchen operations."
                  : "Join our handheld platform to manage orders and kitchen tickets."}
              </Text>
            </View>

            {/* Login / Create Account Tabs */}
            <View style={styles.tabs}>
              <TouchableOpacity
                style={[styles.tab, mode === "login" && styles.tabActive]}
                onPress={() => switchMode("login")}
                disabled={loading}
              >
                <Text
                  style={[styles.tabText, mode === "login" && styles.tabTextActive]}
                >
                  Login
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tab, mode === "register" && styles.tabActive]}
                onPress={() => switchMode("register")}
                disabled={loading}
              >
                <Text
                  style={[
                    styles.tabText,
                    mode === "register" && styles.tabTextActive,
                  ]}
                >
                  Create Account
                </Text>
              </TouchableOpacity>
            </View>

            {/* Compact Server Connection Bar */}
            <View style={styles.serverBar}>
              <View style={styles.serverSummaryRow}>
                <Text style={styles.serverSummaryText}>
                  Server: <Text style={styles.serverHostBold}>{parsedServer.host}:{parsedServer.port}</Text>
                </Text>
                <TouchableOpacity onPress={() => setShowServerConfig((v) => !v)}>
                  <Text style={styles.serverToggleText}>
                    {showServerConfig ? "Done" : "Change"}
                  </Text>
                </TouchableOpacity>
              </View>

              {showServerConfig && (
                <View style={styles.serverExpanded}>
                  <TextInput
                    style={styles.input}
                    value={serverIp}
                    onChangeText={handleServerIpInput}
                    placeholder="e.g. 10.0.2.2 or 192.168.1.39"
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <View style={styles.presetRow}>
                    {serverPresets.map((preset) => (
                      <TouchableOpacity
                        key={preset.key}
                        style={[
                          styles.presetChip,
                          preset.active && styles.presetChipActive,
                        ]}
                        onPress={preset.onPress}
                      >
                        <Text
                          style={[
                            styles.presetChipText,
                            preset.active && styles.presetChipTextActive,
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
            </View>

            {mode === "login" ? (
              <View style={styles.form}>
                <Text style={styles.label}>Email Address</Text>
                <TextInput
                  style={styles.input}
                  value={loginEmail}
                  onChangeText={(text) => {
                    setLoginEmail(text);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="Enter your Email"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={styles.label}>Password</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    value={loginPassword}
                    onChangeText={(text) => {
                      setLoginPassword(text);
                      if (errorMessage) setErrorMessage("");
                    }}
                    placeholder="Enter your Password"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showLoginPassword}
                    autoCapitalize="none"
                    returnKeyType="go"
                    onSubmitEditing={handleLogin}
                  />
                  <TouchableOpacity
                    style={styles.showHideBtn}
                    onPress={() => setShowLoginPassword((prev) => !prev)}
                  >
                    <Text style={styles.showHideText}>
                      {showLoginPassword ? "Hide" : "Show"}
                    </Text>
                  </TouchableOpacity>
                </View>

                {!!errorMessage && (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.submitBtn, loading && styles.submitBtnDisabled]}
                  onPress={handleLogin}
                  disabled={loading}
                >
                  <Text style={styles.submitBtnText}>
                    {loading ? "Logging In..." : "Login to Account"}
                  </Text>
                </TouchableOpacity>

                <View style={styles.footerSwitch}>
                  <Text style={styles.footerText}>New staff member? </Text>
                  <TouchableOpacity onPress={() => switchMode("register")}>
                    <Text style={styles.footerLink}>Create an account</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.form}>
                <Text style={styles.label}>Full Name</Text>
                <TextInput
                  style={styles.input}
                  value={fullName}
                  onChangeText={(text) => {
                    setFullName(text);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="e.g. Priya Sharma"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="words"
                />

                <Text style={styles.label}>Username</Text>
                <TextInput
                  style={styles.input}
                  value={username}
                  onChangeText={(text) => {
                    setUsername(text);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="e.g. priya_sharma"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={styles.label}>Email Address</Text>
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="priya@smarthotelsystem.com"
                  placeholderTextColor="#94A3B8"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={styles.label}>
                  Phone Number <Text style={styles.optionalTag}>(Optional)</Text>
                </Text>
                <TextInput
                  style={styles.input}
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="9876543210"
                  placeholderTextColor="#94A3B8"
                  keyboardType="phone-pad"
                />

                <Text style={styles.label}>Staff Role</Text>
                <View style={styles.roleRow}>
                  {REGISTER_ROLES.map((item) => {
                    const active = roleName === item.value;
                    return (
                      <TouchableOpacity
                        key={item.value}
                        style={[styles.roleChip, active && styles.roleChipActive]}
                        onPress={() => setRoleName(item.value)}
                      >
                        <Text
                          style={[
                            styles.roleChipText,
                            active && styles.roleChipTextActive,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>Password</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    value={regPassword}
                    onChangeText={(text) => {
                      setRegPassword(text);
                      if (highlightUnmetRules) setHighlightUnmetRules(false);
                      if (errorMessage) setErrorMessage("");
                    }}
                    placeholder="Create a strong password"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showRegPassword}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={styles.showHideBtn}
                    onPress={() => setShowRegPassword((prev) => !prev)}
                  >
                    <Text style={styles.showHideText}>
                      {showRegPassword ? "Hide" : "Show"}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 2x2 Password Rules Checklist */}
                <View style={styles.rulesGrid}>
                  <View style={styles.rulesRow}>
                    {renderRule(passwordChecks.length, "8+ chars")}
                    {renderRule(passwordChecks.uppercase, "Uppercase")}
                  </View>
                  <View style={styles.rulesRow}>
                    {renderRule(passwordChecks.lowercase, "Lowercase")}
                    {renderRule(passwordChecks.number, "Number")}
                  </View>
                </View>

                <Text style={styles.label}>Confirm Password</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    style={styles.passwordInput}
                    value={confirmPassword}
                    onChangeText={(text) => {
                      setConfirmPassword(text);
                      if (errorMessage) setErrorMessage("");
                    }}
                    placeholder="Re-enter your password"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                    returnKeyType="go"
                    onSubmitEditing={handleRegister}
                  />
                  <TouchableOpacity
                    style={styles.showHideBtn}
                    onPress={() => setShowConfirmPassword((prev) => !prev)}
                  >
                    <Text style={styles.showHideText}>
                      {showConfirmPassword ? "Hide" : "Show"}
                    </Text>
                  </TouchableOpacity>
                </View>

                {passwordsMatch && (
                  <Text style={[styles.hintText, styles.hintSuccess]}>
                    Passwords match
                  </Text>
                )}
                {passwordsMismatch && (
                  <Text style={[styles.hintText, styles.hintError]}>
                    Passwords do not match
                  </Text>
                )}

                {!!errorMessage && (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.submitBtn, loading && styles.submitBtnDisabled]}
                  onPress={handleRegister}
                  disabled={loading}
                >
                  <Text style={styles.submitBtnText}>
                    {loading ? "Creating Account..." : "Create Account"}
                  </Text>
                </TouchableOpacity>

                <View style={styles.footerSwitch}>
                  <Text style={styles.footerText}>Already have an account? </Text>
                  <TouchableOpacity onPress={() => switchMode("login")}>
                    <Text style={styles.footerLink}>Login</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#10213D",
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 24,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  cardWide: {
    maxWidth: 460,
  },
  brand: {
    alignItems: "center",
    marginBottom: 18,
  },
  logoBox: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: "#EFF4FF",
    borderWidth: 1,
    borderColor: "#DBEAFE",
    alignItems: "center",
    justifyContent: "center",
  },
  bellStem: {
    width: 6,
    height: 3,
    borderRadius: 2,
    backgroundColor: "#172B4D",
    marginBottom: 1,
  },
  bellDome: {
    width: 20,
    height: 11,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    backgroundColor: "#172B4D",
  },
  bellBase: {
    width: 24,
    height: 3,
    borderRadius: 2,
    backgroundColor: "#D6A85F",
    marginTop: 2,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    color: "#0F172A",
    marginTop: 12,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 13,
    color: "#475569",
    marginTop: 5,
    textAlign: "center",
    lineHeight: 19,
  },
  tabs: {
    flexDirection: "row",
    backgroundColor: "#F1F5F9",
    borderRadius: 8,
    padding: 4,
    marginBottom: 14,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: "center",
  },
  tabActive: {
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  tabText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#627D98",
  },
  tabTextActive: {
    color: "#172B4D",
  },
  serverBar: {
    backgroundColor: "#F8FAFC",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  serverSummaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  serverSummaryText: {
    fontSize: 12,
    color: "#627D98",
  },
  serverHostBold: {
    color: "#172B4D",
    fontWeight: "600",
  },
  serverToggleText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#172B4D",
    textDecorationLine: "underline",
  },
  serverExpanded: {
    marginTop: 10,
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 8,
  },
  presetChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  presetChipActive: {
    backgroundColor: "#172B4D",
    borderColor: "#172B4D",
  },
  presetChipText: {
    fontSize: 11,
    color: "#64748B",
    fontWeight: "600",
  },
  presetChipTextActive: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  form: {
    width: "100%",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: "#102A43",
    marginTop: 12,
    marginBottom: 6,
  },
  optionalTag: {
    fontWeight: "400",
    color: "#627D98",
  },
  input: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#102A43",
    backgroundColor: "#FFFFFF",
  },
  passwordWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#102A43",
  },
  showHideBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  showHideText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#627D98",
  },
  roleRow: {
    flexDirection: "row",
    gap: 10,
  },
  roleChip: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#F8FAFC",
  },
  roleChipActive: {
    backgroundColor: "#172B4D",
    borderColor: "#172B4D",
  },
  roleChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#334E68",
  },
  roleChipTextActive: {
    color: "#FFFFFF",
  },
  rulesGrid: {
    marginTop: 10,
    gap: 6,
  },
  rulesRow: {
    flexDirection: "row",
  },
  ruleItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  ruleCheck: {
    fontSize: 13,
    fontWeight: "700",
    color: "#52606D",
  },
  ruleText: {
    fontSize: 13,
    color: "#52606D",
  },
  ruleMet: {
    color: "#16A34A",
    fontWeight: "600",
  },
  ruleError: {
    color: "#DC2626",
  },
  hintText: {
    fontSize: 12,
    marginTop: 6,
  },
  hintSuccess: {
    color: "#16A34A",
  },
  hintError: {
    color: "#DC2626",
  },
  errorBox: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 14,
  },
  errorText: {
    color: "#DC2626",
    fontSize: 12,
    fontWeight: "500",
  },
  submitBtn: {
    backgroundColor: "#172B4D",
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 16,
  },
  submitBtnDisabled: {
    opacity: 0.65,
  },
  submitBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  footerSwitch: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 16,
  },
  footerText: {
    fontSize: 13,
    color: "#627D98",
  },
  footerLink: {
    fontSize: 13,
    fontWeight: "700",
    color: "#172B4D",
    textDecorationLine: "underline",
  },
});
