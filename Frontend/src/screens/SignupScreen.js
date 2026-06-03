import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import axios from "axios";
import { AUTH_BASE_URL } from "../config/api";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizePhone = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const hadPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (hadPlus) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits;
};

const digitsCount = (value) => String(value || "").replace(/\D/g, "").length;

export default function SignupScreen({ navigation }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [userType, setUserType] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");

  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState("form"); // form | otp
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [otpExpirySeconds, setOtpExpirySeconds] = useState(0);

  const normalizedEmail = useMemo(() => String(email || "").trim().toLowerCase(), [email]);
  const normalizedPhone = useMemo(() => normalizePhone(phone), [phone]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return undefined;
    const id = setInterval(() => {
      setCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (otpExpirySeconds <= 0) return undefined;
    const id = setInterval(() => {
      setOtpExpirySeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [otpExpirySeconds]);

  const validateForm = () => {
    if (!name.trim() || !normalizedEmail || !normalizedPhone || !userType || !password.trim()) {
      return "All fields are required.";
    }
    if (name.trim().length < 2) return "Name must be at least 2 characters.";
    if (!EMAIL_REGEX.test(normalizedEmail)) return "Please enter a valid email address.";
    const phoneDigits = digitsCount(normalizedPhone);
    if (phoneDigits < 10 || phoneDigits > 15) return "Please enter a valid phone number.";
    if (password.trim().length < 6) return "Password must be at least 6 characters.";
    return "";
  };

  const requestOtp = async () => {
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setError("");
    setInfo("");
    setLoading(true);

    try {
      const response = await axios.post(`${AUTH_BASE_URL}/signup/request-otp`, {
        name: name.trim(),
        email: normalizedEmail,
        phone: normalizedPhone,
        userType,
        password,
      });

      const { status, message, result } = response.data || {};
      if (status !== 200) {
        setError(message || "Could not send OTP.");
        return;
      }

      setStep("otp");
      setOtp("");
      setCooldownSeconds(Number(result?.resendAfterSeconds || 45));
      setOtpExpirySeconds(Number(result?.expiresInSeconds || 600));
      setInfo(message || "OTP sent to your email.");
    } catch (err) {
      if (err.response) {
        setError(err.response.data?.message || "Could not send OTP.");
      } else {
        setError("Network error. Please check your connection.");
      }
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async () => {
    const code = String(otp || "").trim();
    if (!code) {
      setError("Please enter OTP.");
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError("OTP must be 6 digits.");
      return;
    }

    setError("");
    setInfo("");
    setLoading(true);

    try {
      const response = await axios.post(`${AUTH_BASE_URL}/signup/verify-otp`, {
        email: normalizedEmail,
        otp: code,
      });

      const { status, message } = response.data || {};
      if (status !== 200) {
        setError(message || "OTP verification failed.");
        return;
      }

      Alert.alert("Success", message || "Signup successful.");
      navigation.replace("Login");
    } catch (err) {
      if (err.response) {
        setError(err.response.data?.message || "OTP verification failed.");
      } else {
        setError("Network error. Please check your connection.");
      }
    } finally {
      setLoading(false);
    }
  };

  const resendOtp = async () => {
    if (cooldownSeconds > 0 || loading) return;
    await requestOtp();
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>{step === "form" ? "Create Account" : "Verify Email"}</Text>
        <Text style={styles.subtitle}>
          {step === "form"
            ? "Sign up with valid email and phone to continue"
            : `Enter the OTP sent to ${normalizedEmail || "your email"}`}
        </Text>

        {!!error && <Text style={styles.errorText}>{error}</Text>}
        {!!info && <Text style={styles.infoText}>{info}</Text>}

        {step === "form" ? (
          <>
            <View style={styles.inputContainer}>
              <Ionicons name="person-outline" size={20} color="#475569" />
              <TextInput
                placeholder="Full Name"
                style={styles.input}
                value={name}
                onChangeText={setName}
              />
            </View>

            <View style={styles.inputContainer}>
              <Ionicons name="mail-outline" size={20} color="#475569" />
              <TextInput
                placeholder="Email Address"
                style={styles.input}
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>

            <View style={styles.inputContainer}>
              <Ionicons name="call-outline" size={20} color="#475569" />
              <TextInput
                placeholder="Phone Number"
                style={styles.input}
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            <View style={styles.selectContainer}>
              <Text style={styles.selectLabel}>Select Type</Text>
              <View style={styles.selectOptions}>
                <TouchableOpacity
                  style={[styles.selectOption, userType === "Driver" && styles.selectedOption]}
                  onPress={() => setUserType("Driver")}
                >
                  <Text style={[styles.selectText, userType === "Driver" && styles.selectedText]}>Driver</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.selectOption, userType === "Passenger" && styles.selectedOption]}
                  onPress={() => setUserType("Passenger")}
                >
                  <Text style={[styles.selectText, userType === "Passenger" && styles.selectedText]}>
                    Passenger
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.inputContainer}>
              <Ionicons name="lock-closed-outline" size={20} color="#475569" />
              <TextInput
                placeholder="Password (min 6 chars)"
                style={styles.input}
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
            </View>

            <TouchableOpacity style={styles.button} onPress={requestOtp} disabled={loading}>
              {loading ? <ActivityIndicator size="small" color="#ffffff" /> : <Text style={styles.buttonText}>Send OTP</Text>}
            </TouchableOpacity>
          </>
        ) : (
          <>
            <View style={styles.inputContainer}>
              <Ionicons name="key-outline" size={20} color="#475569" />
              <TextInput
                placeholder="Enter 6-digit OTP"
                style={styles.input}
                keyboardType="number-pad"
                value={otp}
                onChangeText={(v) => setOtp(v.replace(/\D/g, "").slice(0, 6))}
                maxLength={6}
              />
            </View>

            <Text style={styles.helperText}>
              OTP expires in {Math.max(0, Math.floor(otpExpirySeconds / 60))}m {otpExpirySeconds % 60}s
            </Text>

            <TouchableOpacity style={styles.button} onPress={verifyOtp} disabled={loading}>
              {loading ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text style={styles.buttonText}>Verify & Complete Signup</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.secondaryButton, cooldownSeconds > 0 && styles.disabledButton]}
              onPress={resendOtp}
              disabled={cooldownSeconds > 0 || loading}
            >
              <Text style={styles.secondaryButtonText}>
                {cooldownSeconds > 0 ? `Resend OTP in ${cooldownSeconds}s` : "Resend OTP"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.backLinkWrap}
              onPress={() => {
                setStep("form");
                setError("");
                setInfo("");
                setOtp("");
              }}
              disabled={loading}
            >
              <Text style={styles.backLink}>Edit details</Text>
            </TouchableOpacity>
          </>
        )}

        <View style={styles.footer}>
          <Text style={styles.footerText}>Already have an account?</Text>
          <TouchableOpacity onPress={() => navigation.navigate("Login")}>
            <Text style={styles.loginText}> Login</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: "#e2e8f0",
    padding: 20,
    justifyContent: "center",
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#0f172a",
    marginBottom: 6,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 14,
    color: "#475569",
    marginBottom: 22,
    textAlign: "center",
  },
  errorText: {
    color: "#b91c1c",
    textAlign: "center",
    marginBottom: 10,
    fontSize: 13,
    fontWeight: "600",
  },
  infoText: {
    color: "#0369a1",
    textAlign: "center",
    marginBottom: 10,
    fontSize: 13,
    fontWeight: "600",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    paddingHorizontal: 12,
    paddingVertical: 13,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    marginLeft: 10,
    fontSize: 14,
    color: "#0f172a",
  },
  selectContainer: {
    marginBottom: 14,
  },
  selectLabel: {
    fontSize: 14,
    color: "#334155",
    marginBottom: 8,
    fontWeight: "600",
  },
  selectOptions: {
    flexDirection: "row",
    gap: 10,
  },
  selectOption: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    alignItems: "center",
  },
  selectedOption: {
    backgroundColor: "#0ea5a4",
    borderColor: "#0f766e",
  },
  selectText: {
    fontSize: 14,
    color: "#334155",
    fontWeight: "600",
  },
  selectedText: {
    color: "#ffffff",
  },
  button: {
    backgroundColor: "#0f766e",
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 6,
    alignItems: "center",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  secondaryButton: {
    marginTop: 10,
    borderRadius: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#0f766e",
    alignItems: "center",
    backgroundColor: "#f0fdfa",
  },
  secondaryButtonText: {
    color: "#0f766e",
    fontWeight: "700",
  },
  disabledButton: {
    opacity: 0.6,
  },
  helperText: {
    color: "#64748b",
    fontSize: 12,
    marginBottom: 6,
    marginTop: -3,
    textAlign: "right",
  },
  backLinkWrap: {
    marginTop: 12,
    alignItems: "center",
  },
  backLink: {
    color: "#2563eb",
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 22,
  },
  footerText: {
    color: "#64748b",
  },
  loginText: {
    color: "#0f766e",
    fontWeight: "700",
  },
});
