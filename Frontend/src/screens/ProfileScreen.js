import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  TextInput,
  Image,
  Alert,
  ActivityIndicator,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AUTH_BASE_URL } from "../config/api";

const BASE_URL = AUTH_BASE_URL;

export default function ProfileScreen(props) {
  // support both prop-based navigation and hook-based navigation (defensive)
  const navigation = props.navigation ?? useNavigation();
  const [editVisible, setEditVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const [profile, setProfile] = useState({
    _id: "",
    name: "",
    email: "",
    phone: "",
    avatar: null,
  });

  /* ================= GET USER ================= */
  const fetchProfile = async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      let userId = await AsyncStorage.getItem("userId");
      // fallback to stored user object if userId not separately saved
      if (!userId) {
        const userJson = await AsyncStorage.getItem("user");
        if (userJson) {
          try {
            const parsed = JSON.parse(userJson);
            userId = parsed._id || parsed.id;
          } catch (e) {
            console.warn("Failed to parse stored user:", e);
          }
        }
      }
      console.log("Fetching profile for user ID:", userId);

      if (!userId || !token) {
        setLoading(false);
        Alert.alert("Not logged in", "Please log in to view your profile");
        navigation.replace("Login");
        return;
      }

      const response = await fetch(`${BASE_URL}/${userId}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        Alert.alert("Error", data.message || "Failed to load profile");
        return;
      }

      const user = (data.result && data.result.user) || {};
      setProfile({
        _id: user._id || "",
        name: user.name || "",
        email: user.email || "",
        phone: user.phone || "",
        // prefer backend `profilePicture` if present, else fallback to any avatar or null
        avatar: user.profilePicture || user.avatar || null,
      });
    } catch (error) {
      Alert.alert("Error", "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProfile();
  }, []);

  /* ================= UPDATE USER ================= */
  const updateProfile = async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");

      const response = await fetch(`${BASE_URL}/${profile._id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: profile.name,
          email: profile.email,
          phone: profile.phone,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        Alert.alert("Update Failed", data.message);
        return;
      }

      Alert.alert("Success", "Profile updated successfully");
      setEditVisible(false);
      fetchProfile();
    } catch (error) {
      Alert.alert("Error", "Failed to update profile");
    }
  };

  /* ================= IMAGE PICKER & UPLOAD ================= */
  const getFileInfo = (uri) => {
    const name = uri.split("/").pop();
    const match = name.match(/\.([^\.]+)$/);
    const ext = match ? match[1].toLowerCase() : "jpg";
    let type = "image/jpeg";
    if (ext === "png") type = "image/png";
    else if (ext === "gif") type = "image/gif";
    return { name, type };
  };

  const uploadImageToServer = async (uri) => {
    try {
      setUploading(true);
      const token = await AsyncStorage.getItem("accessToken");
      if (!token || !profile._id) {
        Alert.alert("Not logged in", "Please log in to upload image");
        setUploading(false);
        return null;
      }

      const formData = new FormData();

      const { name, type } = getFileInfo(uri);

      // For web, create a File via fetch blob
      if (Platform.OS === "web") {
        const response = await fetch(uri);
        const blob = await response.blob();
        const file = new File([blob], name, { type });
        formData.append("profilePicture", file);
      } else {
        // React Native and Expo
        formData.append("profilePicture", {
          uri,
          name,
          type,
        });
      }

      const res = await fetch(`${BASE_URL}/${profile._id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          // Note: DO NOT set Content-Type; fetch will set multipart boundary
        },
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        console.warn("Upload failed:", data);
        Alert.alert("Upload Failed", data.message || "Could not upload image");
        setUploading(false);
        return null;
      }

      const updatedUser = data.result;
      // update UI and storage
      setProfile((prev) => ({
        ...prev,
        avatar: updatedUser.profilePicture || updatedUser.avatar || prev.avatar,
      }));
      // Update stored user
      try {
        await AsyncStorage.setItem("user", JSON.stringify(updatedUser));
        if (updatedUser._id) await AsyncStorage.setItem("userId", updatedUser._id);
      } catch (e) {
        console.warn("Failed to update stored user:", e);
      }

      setUploading(false);
      Alert.alert("Success", "Profile picture updated");
      return updatedUser;
    } catch (e) {
      console.error("uploadImageToServer error:", e);
      setUploading(false);
      Alert.alert("Error", "Failed to upload image");
      return null;
    }
  };

  const pickImage = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission Required", "Gallery access required");
      return;
    }

    try {
      const mediaTypesOption =
        (ImagePicker.MediaType && ImagePicker.MediaType.Images) ||
        (ImagePicker.MediaTypeOptions && ImagePicker.MediaTypeOptions.Images) ||
        // final fallback string accepted by some versions
        "Images";

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: mediaTypesOption,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });

      if (!result.canceled) {
        const pickedUri = result.assets[0].uri;
        // show preview immediately
        setProfile({ ...profile, avatar: pickedUri });
        // upload to backend
        await uploadImageToServer(pickedUri);
      }
    } catch (e) {
      console.warn("Image picker failed:", e);
      Alert.alert("Error", "Unable to open image picker");
    }
  };

  if (loading) {
    return (
      <View style={styles.loader}>
        <ActivityIndicator size="large" color="#2563EB" />
      </View>
    );
  }

  return (
    <>
      <ScrollView style={styles.container}>
        <LinearGradient colors={["#0072ff", "#00c6a2"]} style={styles.header}>
          <View style={styles.avatar}>
            {profile.avatar ? (
              <Image source={{ uri: profile.avatar }} style={styles.avatarImage} />
            ) : (
              <Ionicons name="person" size={36} color="#2563EB" />
            )}
          </View>

          <Text style={styles.name}>{profile.name}</Text>
          <Text style={styles.email}>{profile.email}</Text>
        </LinearGradient>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Contact Information</Text>

          <View style={styles.infoRow}>
            <Ionicons name="mail-outline" size={20} color="#6B7280" />
            <Text style={styles.infoText}>{profile.email}</Text>
          </View>

          <View style={styles.infoRow}>
            <Ionicons name="call-outline" size={20} color="#6B7280" />
            <Text style={styles.infoText}>{profile.phone}</Text>
          </View>
        </View>

        {/* Options */}
        <View style={styles.options}>
          <Option
            icon="person-outline"
            title="Edit Profile"
            onPress={() => setEditVisible(true)}
          />
        </View>

        <TouchableOpacity
          style={styles.logoutButton}
          onPress={async () => {
            try {
              await AsyncStorage.removeItem("accessToken");
              await AsyncStorage.removeItem("refreshToken");
              await AsyncStorage.removeItem("user");
              await AsyncStorage.removeItem("userId");
            } catch (e) {
              console.warn("Failed to clear auth keys:", e);
            }
            // guard: prefer replace, fallback to navigate
            if (navigation && typeof navigation.replace === 'function') {
              navigation.replace("Login");
            } else if (navigation && typeof navigation.navigate === 'function') {
              navigation.navigate("Login");
            } else {
              console.warn('No navigation available to redirect to Login');
            }
          }}
        >
          <Ionicons name="log-out-outline" size={20} color="#DC2626" />
          <Text style={styles.logoutText}>Logout</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* ================= EDIT MODAL ================= */}
      <Modal visible={editVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <Text style={styles.modalTitle}>Edit Profile</Text>

            <TouchableOpacity style={styles.imagePicker} onPress={pickImage}>
              {uploading ? (
                <ActivityIndicator size="small" color="#2563EB" />
              ) : profile.avatar ? (
                <Image source={{ uri: profile.avatar }} style={styles.modalAvatar} />
              ) : (
                <Ionicons name="camera" size={28} color="#6B7280" />
              )}
            </TouchableOpacity>

            <TextInput
              style={styles.input}
              placeholder="Name"
              value={profile.name}
              onChangeText={(text) => setProfile({ ...profile, name: text })}
            />

            <TextInput
              style={styles.input}
              placeholder="Email"
              value={profile.email}
              onChangeText={(text) => setProfile({ ...profile, email: text })}
            />

            <TextInput
              style={styles.input}
              placeholder="Phone"
              value={profile.phone}
              onChangeText={(text) => setProfile({ ...profile, phone: text })}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditVisible(false)}>
                <Text>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.saveBtn} onPress={updateProfile}>
                <Text style={{ color: "#fff", textAlign: "center" }}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

/* Option Component */
const Option = ({ icon, title, onPress }) => (
  <TouchableOpacity style={styles.optionRow} onPress={onPress}>
    <View style={styles.optionLeft}>
      <Ionicons name={icon} size={20} color="#374151" />
      <Text style={styles.optionText}>{title}</Text>
    </View>
    <Ionicons name="chevron-forward" size={20} color="#9CA3AF" />
  </TouchableOpacity>
);

/* ================= STYLES ================= */
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  loader: { flex: 1, justifyContent: "center", alignItems: "center" },

  header: {
    paddingTop: 50,
    paddingBottom: 30,
    alignItems: "center",
  },

  avatar: {
    width: 80,
    height: 80,
    backgroundColor: "#fff",
    borderRadius: 40,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
    overflow: "hidden",
  },

  avatarImage: { width: "100%", height: "100%" },

  name: { fontSize: 22, fontWeight: "bold", color: "#fff" },
  email: { fontSize: 14, color: "#E0F2FE" },

  section: {
    backgroundColor: "#fff",
    margin: 20,
    borderRadius: 12,
    padding: 15,
  },

  sectionTitle: { fontSize: 16, fontWeight: "600", marginBottom: 10 },

  infoRow: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  infoText: { marginLeft: 10 },
  
  options: { backgroundColor: "#fff", marginHorizontal: 20, borderRadius: 12 },

  optionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    padding: 15,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },

  optionLeft: { flexDirection: "row", alignItems: "center" },
  optionText: { marginLeft: 10, fontSize: 14 },

  logoutButton: {
    margin: 20,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    borderRadius: 10,
    padding: 14,
    flexDirection: "row",
    justifyContent: "center",
  },

  logoutText: { color: "#DC2626", marginLeft: 8 },

  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    padding: 20,
  },

  modalContainer: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 20,
  },

  modalTitle: { fontSize: 18, fontWeight: "700", marginBottom: 20 },

  imagePicker: {
    alignSelf: "center",
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
  },

  modalAvatar: { width: "100%", height: "100%" },

  input: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },

  modalActions: { flexDirection: "row", marginTop: 10 },

  cancelBtn: {
    flex: 1,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    marginRight: 10,
  },

  saveBtn: {
    flex: 1,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#2563EB",
  },
});
