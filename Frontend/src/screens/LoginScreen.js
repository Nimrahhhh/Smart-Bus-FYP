import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { AUTH_BASE_URL } from "../config/api";

export default function LoginScreen({ navigation }) {
  const [identifier, setIdentifier] = useState(""); // email OR phone
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!identifier.trim() || !password.trim()) {
      setError("Email / Phone and password are required");
      return;
    }

    setError("");
    setLoading(true);

    try {
      const response = await axios.post(
        `${AUTH_BASE_URL}/login`,
        {
          identifier,
          password,
        }
      );

      const { status, result, message } = response.data;

      if (status !== 200) {
        setError(message || "Login failed");
        return;
      }

      const { user, accessToken, refreshToken } = result;

      // Save auth data
      await AsyncStorage.setItem("accessToken", accessToken);
      await AsyncStorage.setItem("refreshToken", refreshToken);
      await AsyncStorage.setItem("user", JSON.stringify(user));
      // persist user id for other screens that expect it
      if (user && (user._id || user.id)) {
        await AsyncStorage.setItem("userId", user._id ? user._id : user.id);
      }

      // Role-based navigation (normalized to avoid case/spacing issues)
      const normalizedUserType = String(user?.userType || "").trim().toLowerCase();
      if (normalizedUserType === "driver") {
        navigation.replace("DriverDashboard");
      } else if (normalizedUserType === "admin") {
        navigation.replace("AdminDashboard");
      } else {
        navigation.replace("Main");
      }
    } catch (err) {
      console.error(err);
      if (err.response) {
        setError(err.response.data.message || "Invalid credentials");
      } else {
        setError("Network error. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>Log In</Text>
        <Text style={styles.subtitle}>Log in to start using Smart Bus</Text>

        {!!error && <Text style={styles.errorText}>{error}</Text>}

        {/* Email / Phone */}
        <View style={styles.inputContainer}>
          <Ionicons name="person-outline" size={20} color="#475569" />
          <TextInput
            placeholder="Email or Phone Number"
            style={styles.input}
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
          />
        </View>

        {/* Password */}
        <View style={styles.inputContainer}>
          <Ionicons name="lock-closed-outline" size={20} color="#475569" />
          <TextInput
            placeholder="Password"
            style={styles.input}
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />
        </View>

        {/* Login Button */}
        <TouchableOpacity style={styles.button} onPress={handleLogin} disabled={loading}>
          {loading ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <Text style={styles.buttonText}>Log In</Text>
          )}
        </TouchableOpacity>

        {/* Signup Redirect */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>Don&apos;t have an account?</Text>
          <TouchableOpacity onPress={() => navigation.navigate("Signup")}>
            <Text style={styles.signupText}> Sign Up</Text>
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
  footer: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 22,
  },
  footerText: {
    color: "#64748b",
  },
  signupText: {
    color: "#0f766e",
    fontWeight: "700",
  },
});
