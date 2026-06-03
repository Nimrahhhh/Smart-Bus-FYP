import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import { PICKUP_BASE_URL, NOTIFICATION_BASE } from "../config/api";

const REFRESH_MS = 4000;

const formatTime = (value) => {
  if (!value) return "just now";
  const diff = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diff) || diff < 0) return "just now";
  const sec = Math.round(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
};

const formatMinorAmount = (amount, currency = "pkr") => {
  const minor = Number(amount);
  if (!Number.isFinite(minor) || minor <= 0) return "--";
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: String(currency || "pkr").toUpperCase(),
      maximumFractionDigits: 0,
    }).format(minor / 100);
  } catch (_e) {
    return `PKR ${(minor / 100).toFixed(0)}`;
  }
};

const toNotification = (item) => {
  const id = item.id || item._id;
  const status = item.status || "pending";
  const fareStatus = String(item?.fare?.status || "pending_driver");
  const paymentStatus = String(item?.payment?.status || "unpaid");
  const baseMessage = `${item.busId} | Seats ${item.seatsRequested} | Stop: ${item.pickupLocation?.label || "Live Stop"}`;

  if (fareStatus !== "locked") {
    return {
      id,
      icon: "cash-outline",
      iconBg: "#FEF3C7",
      iconColor: "#A16207",
      title: "Fare Negotiation Running",
      message: `${baseMessage} | Your offer: ${formatMinorAmount(item?.fare?.passengerOffer, item?.fare?.currency)} | Driver: ${formatMinorAmount(item?.fare?.driverOffer, item?.fare?.currency)}`,
      time: formatTime(item.updatedAt || item.createdAt),
    };
  }

  if (fareStatus === "locked" && paymentStatus !== "paid") {
    return {
      id,
      icon: "card-outline",
      iconBg: "#DBEAFE",
      iconColor: "#1D4ED8",
      title: "Fare Locked - Payment Pending",
      message: `${baseMessage} | Final Fare: ${formatMinorAmount(item?.fare?.finalAmount, item?.fare?.currency)}`,
      time: formatTime(item.updatedAt || item.createdAt),
    };
  }

  if (status === "pending") {
    return {
      id,
      icon: "time-outline",
      iconBg: "#FEF3C7",
      iconColor: "#D97706",
      title: "Pickup Request Pending",
      message: baseMessage,
      time: formatTime(item.updatedAt || item.createdAt),
    };
  }
  if (status === "accepted") {
      return {
      id,
      icon: "checkmark-done-outline",
      iconBg: "#DBEAFE",
      iconColor: "#1D4ED8",
      title: "Driver Accepted Request",
      message: `${baseMessage} | Driver has added seats`,
      time: formatTime(item.updatedAt || item.createdAt),
    };
  }
  if (status === "picked") {
    return {
      id,
      icon: "checkmark-circle",
      iconBg: "#DCFCE7",
      iconColor: "#16A34A",
      title: "Pickup Completed",
      message: baseMessage,
      time: formatTime(item.pickedAt || item.updatedAt),
    };
  }
  return {
    id,
    icon: "alert-circle-outline",
    iconBg: "#FEE2E2",
    iconColor: "#DC2626",
    title: "Request Cancelled",
    message: baseMessage,
    time: formatTime(item.updatedAt || item.createdAt),
  };
};

export default function AlertScreen() {
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [historyAlerts, setHistoryAlerts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const fetchAlerts = async () => {
    try {
      setLoading(true);
      setError("");
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setError("Please login to view alerts.");
        return;
      }

      const res = await fetch(`${PICKUP_BASE_URL}/passenger/alerts`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Failed to load alerts");
        return;
      }

      const active = Array.isArray(data.active) ? data.active : [];
      const history = Array.isArray(data.history) ? data.history : [];
      const notifications = Array.isArray(data.notifications) ? data.notifications : [];

      const pickupMapped = active.map((item) => {
        const mapped = toNotification(item);
        return {
          ...mapped,
          timeSort: new Date(item.updatedAt || item.createdAt).getTime(),
        };
      });

      const notifIconMap = {
        delay: { icon: "time-outline", iconBg: "#FEF3C7", iconColor: "#D97706" },
        route_change: { icon: "swap-horizontal-outline", iconBg: "#E0E7FF", iconColor: "#1D4ED8" },
        arrival: { icon: "location-outline", iconBg: "#DCFCE7", iconColor: "#16A34A" },
        info: { icon: "notifications-outline", iconBg: "#DBEAFE", iconColor: "#1D4ED8" },
      };

      const notifMapped = notifications.map((n) => {
        const t = new Date(n.createdAt || Date.now()).getTime();
        const meta = notifIconMap[n.type] || notifIconMap.info;
        return {
          id: String(n.id || n._id),
          icon: meta.icon,
          iconBg: meta.iconBg,
          iconColor: meta.iconColor,
          title: n.title || (n.type === "delay" ? "Bus Delayed" : n.type === "arrival" ? "Bus Arrived" : "Notice"),
          message: n.message || "",
          time: formatTime(n.createdAt),
          timeSort: t,
        };
      });

      const mergedActive = [...notifMapped, ...pickupMapped].sort((a, b) => b.timeSort - a.timeSort);

      setActiveAlerts(mergedActive);
      setHistoryAlerts(history.map(toNotification));
    } catch (fetchError) {
      setError(fetchError.message || "Failed to load alerts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAlerts();
    const interval = setInterval(fetchAlerts, REFRESH_MS);
    return () => clearInterval(interval);
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      fetchAlerts();
      return undefined;
    }, [])
  );

  return (
    <ScrollView style={styles.container}>
      <LinearGradient colors={["#0072ff", "#00c6a2"]} style={styles.header}>
        <Text style={styles.headerTitle}>Notifications</Text>
        <Text style={styles.headerSubtitle}>Active alerts and pickup history</Text>
      </LinearGradient>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Active Alerts</Text>
        <TouchableOpacity onPress={fetchAlerts}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color="#2563EB" />
        </View>
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : activeAlerts.length === 0 ? (
        <Text style={styles.emptyText}>No active alerts</Text>
      ) : (
        activeAlerts.map((item) => <NotificationCard key={item.id} {...item} />)
      )}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>History</Text>
      </View>

      {historyAlerts.length === 0 ? (
        <Text style={styles.emptyText}>No history yet</Text>
      ) : (
        historyAlerts.map((item) => <NotificationCard key={item.id} {...item} />)
      )}
    </ScrollView>
  );
}

function NotificationCard({ icon, iconBg, iconColor, title, message, time }) {
  return (
    <View style={styles.card}>
      <View style={[styles.iconBox, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={22} color={iconColor} />
      </View>

      <View style={styles.textContainer}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Text style={styles.cardMessage}>{message}</Text>
        <Text style={styles.time}>{time}</Text>
      </View>

      <View style={styles.dot} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  header: {
    padding: 24,
    paddingTop: 50,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  headerTitle: { fontSize: 24, fontWeight: "bold", color: "#fff" },
  headerSubtitle: { fontSize: 14, color: "#E0F2FE", marginTop: 4 },
  sectionHeader: {
    marginTop: 16,
    marginHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#111827" },
  refreshText: { color: "#2563EB", fontWeight: "700" },
  card: {
    flexDirection: "row",
    backgroundColor: "#fff",
    marginHorizontal: 16,
    marginTop: 12,
    padding: 16,
    borderRadius: 14,
    elevation: 2,
    alignItems: "center",
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  textContainer: { flex: 1, marginLeft: 12 },
  cardTitle: { fontSize: 15, fontWeight: "600", color: "#111827" },
  cardMessage: { fontSize: 13, color: "#6B7280", marginVertical: 2 },
  time: { fontSize: 11, color: "#9CA3AF" },
  dot: { width: 8, height: 8, backgroundColor: "#2563EB", borderRadius: 4 },
  loadingWrap: { marginTop: 16, alignItems: "center" },
  emptyText: { marginTop: 12, marginHorizontal: 16, color: "#6B7280", fontWeight: "600" },
  errorText: { marginTop: 12, marginHorizontal: 16, color: "#DC2626", fontWeight: "600" },
});
