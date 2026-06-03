import React, { useEffect, useMemo, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  Modal,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ADMIN_BASE_URL, LOCATION_BASE_URL } from "../config/api";

// ─── Constants ────────────────────────────────────────────────────────────────
const emptyAnalytics = {
  totalDrivers: 0,
  onDutyDrivers: 0,
  totalBuses: 0,
  totalPassengers: 0,
  totalFromLocations: 0,
  totalToLocations: 0,
  busesByLoad: { full: 0, half: 0, empty: 0 },
};

const TABS = [
  { key: "overview", label: "Overview", icon: "stats-chart-outline" },
  { key: "drivers", label: "Drivers", icon: "bus-outline" },
  { key: "transactions", label: "Transactions", icon: "card-outline" },
  { key: "locations", label: "Locations", icon: "location-outline" },
];

const TX_FILTERS = ["all", "paid", "pending", "unpaid", "failed"];

const toNumberText = (value) => String(value || "").replace(/[^0-9.-]/g, "");
const getLocationIdentifier = (item) => item?._id || item?.id || "";

const formatCurrency = (minor, currency = "PKR") => {
  const amt = Number(minor) / 100;
  if (!Number.isFinite(amt)) return "— PKR";
  return `${amt.toFixed(2)} ${String(currency).toUpperCase()}`;
};

const formatDate = (value) => {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleDateString("en-PK", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
};

const formatDateTime = (value) => {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("en-PK", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
};

// ─── Status Badge Config ──────────────────────────────────────────────────────
const paymentBadge = (status) => {
  const map = {
    paid: { bg: "#DCFCE7", text: "#166534", label: "Paid" },
    pending: { bg: "#FEF9C3", text: "#854D0E", label: "Pending" },
    unpaid: { bg: "#F3F4F6", text: "#374151", label: "Unpaid" },
    failed: { bg: "#FEE2E2", text: "#991B1B", label: "Failed" },
  };
  return map[status] || map.unpaid;
};

const busBadge = (status) => {
  const map = {
    Empty: { bg: "#DCFCE7", text: "#166534" },
    Half: { bg: "#FEF9C3", text: "#854D0E" },
    Full: { bg: "#FEE2E2", text: "#991B1B" },
  };
  return map[status] || { bg: "#F3F4F6", text: "#374151" };
};

// ─────────────────────────────────────────────────────────────────────────────
// Main Component
// ─────────────────────────────────────────────────────────────────────────────
export default function AdminDashboard({ navigation }) {
  const [adminName, setAdminName] = useState("Admin");
  const [activeTab, setActiveTab] = useState("overview");

  // Overview state
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [analytics, setAnalytics] = useState(emptyAnalytics);
  const [busRows, setBusRows] = useState([]);

  // Drivers state
  const [driversLoading, setDriversLoading] = useState(false);
  const [drivers, setDrivers] = useState([]);
  const [deletingDriverKey, setDeletingDriverKey] = useState("");
  const [selectedDriver, setSelectedDriver] = useState(null);

  // Transactions state
  const [txLoading, setTxLoading] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [txFilter, setTxFilter] = useState("all");
  const [txSummary, setTxSummary] = useState({ paidCount: 0, paidTotalPKR: "0.00" });
  const [selectedTx, setSelectedTx] = useState(null);

  // Locations state
  const [fromLocations, setFromLocations] = useState([]);
  const [toLocations, setToLocations] = useState([]);
  const [fromForm, setFromForm] = useState({ name: "", lat: "", lng: "" });
  const [toForm, setToForm] = useState({ name: "", lat: "", lng: "" });
  const [submittingFrom, setSubmittingFrom] = useState(false);
  const [submittingTo, setSubmittingTo] = useState(false);
  const [deletingLocKey, setDeletingLocKey] = useState("");

  // ─── Auth Headers ───────────────────────────────────────────────────────────
  const authHeaders = useCallback(async () => {
    const token = await AsyncStorage.getItem("accessToken");
    if (!token) throw new Error("Missing auth token. Please login again.");
    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
  }, []);

  // ─── Fetch Overview ─────────────────────────────────────────────────────────
  const fetchOverview = useCallback(async () => {
    try {
      setOverviewLoading(true);
      const headers = await authHeaders();
      const [analyticsRes, fromRes, toRes] = await Promise.all([
        fetch(`${ADMIN_BASE_URL}/analytics`, { headers }),
        fetch(`${LOCATION_BASE_URL}/from`, { headers }),
        fetch(`${LOCATION_BASE_URL}/to`, { headers }),
      ]);

      const analyticsBody = await analyticsRes.json();
      const fromBody = await fromRes.json();
      const toBody = await toRes.json();

      if (!analyticsRes.ok) throw new Error(analyticsBody.message || "Failed to load analytics");
      if (!fromRes.ok) throw new Error(fromBody.message || "Failed to load from locations");
      if (!toRes.ok) throw new Error(toBody.message || "Failed to load to locations");

      setAnalytics(analyticsBody.analytics || emptyAnalytics);
      setBusRows(Array.isArray(analyticsBody.buses) ? analyticsBody.buses : []);
      setFromLocations(Array.isArray(fromBody.data) ? fromBody.data : []);
      setToLocations(Array.isArray(toBody.data) ? toBody.data : []);
    } catch (error) {
      Alert.alert("Admin Dashboard", error.message || "Failed to load dashboard");
    } finally {
      setOverviewLoading(false);
    }
  }, [authHeaders]);

  // ─── Fetch Drivers ──────────────────────────────────────────────────────────
  const fetchDrivers = useCallback(async () => {
    try {
      setDriversLoading(true);
      const headers = await authHeaders();
      const res = await fetch(`${ADMIN_BASE_URL}/drivers`, { headers });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Failed to load drivers");
      setDrivers(Array.isArray(body.data) ? body.data : []);
    } catch (error) {
      Alert.alert("Drivers", error.message || "Failed to load drivers");
    } finally {
      setDriversLoading(false);
    }
  }, [authHeaders]);

  // ─── Fetch Transactions ─────────────────────────────────────────────────────
  const fetchTransactions = useCallback(
    async (filter = "all") => {
      try {
        setTxLoading(true);
        const headers = await authHeaders();
        const res = await fetch(`${ADMIN_BASE_URL}/transactions?status=${filter}&limit=100`, { headers });
        const body = await res.json();
        if (!res.ok) throw new Error(body.message || "Failed to load transactions");
        setTransactions(Array.isArray(body.data) ? body.data : []);
        setTxSummary(body.summary || { paidCount: 0, paidTotalPKR: "0.00" });
      } catch (error) {
        Alert.alert("Transactions", error.message || "Failed to load transactions");
      } finally {
        setTxLoading(false);
      }
    },
    [authHeaders]
  );

  // ─── Init ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const userJson = await AsyncStorage.getItem("user");
        if (userJson) {
          const user = JSON.parse(userJson);
          if (user?.name) setAdminName(user.name);
        }
      } catch (_e) {}
      fetchOverview();
    })();
  }, [fetchOverview]);

  // ─── Tab change effects ──────────────────────────────────────────────────────
  useEffect(() => {
    if (activeTab === "drivers" && drivers.length === 0) fetchDrivers();
    if (activeTab === "transactions" && transactions.length === 0) fetchTransactions(txFilter);
    if (activeTab === "locations" && fromLocations.length === 0 && toLocations.length === 0) fetchOverview();
  }, [activeTab]);

  // ─── Tx filter change ────────────────────────────────────────────────────────
  useEffect(() => {
    if (activeTab === "transactions") fetchTransactions(txFilter);
  }, [txFilter]);

  // ─── Delete Driver ───────────────────────────────────────────────────────────
  const performDeleteDriver = async (driverId, busId) => {
    try {
      setDeletingDriverKey(String(driverId));
      const headers = await authHeaders();
      const res = await fetch(`${ADMIN_BASE_URL}/drivers/${driverId}`, {
        method: "DELETE",
        headers,
      });
      const body = await res.json();
      if (!res.ok) {
        Alert.alert("Delete Driver", body.message || "Failed to delete driver");
        return;
      }
      setDrivers((prev) => prev.filter((d) => String(d.id) !== String(driverId)));
      setBusRows((prev) => prev.filter((d) => String(d.id) !== String(driverId)));
      setAnalytics((prev) => ({
        ...prev,
        totalDrivers: Math.max(0, prev.totalDrivers - 1),
        totalBuses: Math.max(0, prev.totalBuses - 1),
      }));
      Alert.alert("Success", body.message || `Bus ${busId} deleted`);
    } catch (error) {
      Alert.alert("Delete Driver", error.message || "Failed to delete driver");
    } finally {
      setDeletingDriverKey("");
    }
  };

  const confirmDeleteDriver = (driver) => {
    const msg = `Delete Bus "${driver.busId}"?\nRoute: ${driver.route?.from} → ${driver.route?.to}\nThis will also cancel any active pickup requests.`;
    if (Platform.OS === "web" && typeof globalThis.confirm === "function") {
      if (globalThis.confirm(msg)) performDeleteDriver(driver.id, driver.busId);
      return;
    }
    Alert.alert("Delete Driver / Bus", msg, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => performDeleteDriver(driver.id, driver.busId) },
    ]);
  };

  // ─── Delete Location ─────────────────────────────────────────────────────────
  const performDeleteLocation = async (type, id) => {
    if (!id) {
      Alert.alert("Delete Location", "Location identifier is missing.");
      return;
    }
    try {
      setDeletingLocKey(`${type}:${id}`);
      const headers = await authHeaders();
      const endpoints = [
        `${LOCATION_BASE_URL}/${type}/${id}`,
        `${ADMIN_BASE_URL}/locations/${type}/${id}`,
      ];

      let deleted = false;
      let lastMessage = "Failed to delete location";

      for (const endpoint of endpoints) {
        const res = await fetch(endpoint, { method: "DELETE", headers });
        const body = await res.json().catch(() => ({}));
        if (res.ok) {
          deleted = true;
          lastMessage = body?.message || `${type === "from" ? "From" : "To"} location deleted successfully`;
          break;
        }
        lastMessage = body?.message || lastMessage;
      }

      if (!deleted) {
        Alert.alert("Delete Location", lastMessage);
        return;
      }

      if (type === "from") {
        setFromLocations((prev) => prev.filter((item) => getLocationIdentifier(item) !== id));
      } else {
        setToLocations((prev) => prev.filter((item) => getLocationIdentifier(item) !== id));
      }
      Alert.alert("Success", lastMessage);
      fetchOverview();
    } catch (error) {
      Alert.alert("Delete Location", error.message || "Failed to delete location");
    } finally {
      setDeletingLocKey("");
    }
  };

  const deleteLocation = (type, id) => {
    const label = type === "from" ? "From" : "To";
    if (Platform.OS === "web" && typeof globalThis.confirm === "function") {
      if (globalThis.confirm(`Delete this ${label} location?`)) performDeleteLocation(type, id);
      return;
    }
    Alert.alert("Delete Location", `Are you sure you want to delete this ${label} location?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => performDeleteLocation(type, id) },
    ]);
  };

  // ─── Create Location ─────────────────────────────────────────────────────────
  const createLocation = async (type) => {
    const form = type === "from" ? fromForm : toForm;
    const setSubmitting = type === "from" ? setSubmittingFrom : setSubmittingTo;
    const clearForm =
      type === "from"
        ? () => setFromForm({ name: "", lat: "", lng: "" })
        : () => setToForm({ name: "", lat: "", lng: "" });

    const name = form.name.trim();
    const lat = Number(form.lat);
    const lng = Number(form.lng);

    if (!name) {
      Alert.alert("Validation", `${type === "from" ? "From" : "To"} location name is required`);
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      Alert.alert("Validation", "Latitude must be between -90 and 90");
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      Alert.alert("Validation", "Longitude must be between -180 and 180");
      return;
    }

    try {
      setSubmitting(true);
      const headers = await authHeaders();
      const res = await fetch(`${LOCATION_BASE_URL}/${type}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name, lat, lng }),
      });
      const body = await res.json();
      if (!res.ok) {
        Alert.alert("Create Location", body.message || "Failed to create location");
        return;
      }
      clearForm();
      Alert.alert("Success", `${type === "from" ? "From" : "To"} location added successfully`);
      fetchOverview();
    } catch (error) {
      Alert.alert("Create Location", error.message || "Failed to create location");
    } finally {
      setSubmitting(false);
    }
  };

  // ─── Logout ──────────────────────────────────────────────────────────────────
  const handleLogout = async () => {
    await AsyncStorage.multiRemove(["accessToken", "refreshToken", "user", "userId", "driverId"]);
    navigation.replace("Login");
  };

  const analyticsCards = useMemo(
    () => [
      { label: "Total Drivers", value: analytics.totalDrivers, icon: "people-outline", color: "#1D4ED8", bg: "#EFF6FF" },
      { label: "On Duty", value: analytics.onDutyDrivers, icon: "radio-outline", color: "#16A34A", bg: "#DCFCE7" },
      { label: "Total Buses", value: analytics.totalBuses, icon: "bus-outline", color: "#EA580C", bg: "#FFF7ED" },
      { label: "Passengers", value: analytics.totalPassengers, icon: "person-outline", color: "#7C3AED", bg: "#F5F3FF" },
      { label: "From Stops", value: analytics.totalFromLocations, icon: "navigate-circle-outline", color: "#0891B2", bg: "#ECFEFF" },
      { label: "To Stops", value: analytics.totalToLocations, icon: "flag-outline", color: "#DC2626", bg: "#FEF2F2" },
    ],
    [analytics]
  );

  // ─── Render ──────────────────────────────────────────────────────────────────
  return (
    <View style={styles.screen}>
      {/* Header */}
      <LinearGradient colors={["#0f2027", "#203a43", "#2c5364"]} style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Admin Dashboard</Text>
          <Text style={styles.headerSubtitle}>Welcome back, {adminName}</Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Ionicons name="log-out-outline" size={20} color="#fff" />
        </TouchableOpacity>
      </LinearGradient>

      {/* Tab Bar */}
      <View style={styles.tabBar}>
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tabItem, active && styles.tabItemActive]}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.75}
            >
              <Ionicons
                name={tab.icon}
                size={18}
                color={active ? "#0891B2" : "#9CA3AF"}
              />
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ─── Tab Content ─── */}

      {/* ─── OVERVIEW TAB ─── */}
      {activeTab === "overview" && (
        <ScrollView
          style={styles.tabContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={overviewLoading} onRefresh={fetchOverview} tintColor="#0891B2" />
          }
        >
          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Analytics Overview</Text>
            <TouchableOpacity onPress={fetchOverview} style={styles.refreshPill}>
              <Ionicons name="refresh-outline" size={14} color="#0891B2" />
              <Text style={styles.refreshPillText}>Refresh</Text>
            </TouchableOpacity>
          </View>

          {overviewLoading ? (
            <ActivityIndicator color="#0891B2" style={{ marginTop: 30 }} />
          ) : (
            <>
              <View style={styles.cardsGrid}>
                {analyticsCards.map((card) => (
                  <View key={card.label} style={[styles.analyticsCard, { borderTopColor: card.color }]}>
                    <View style={[styles.analyticsIconBox, { backgroundColor: card.bg }]}>
                      <Ionicons name={card.icon} size={20} color={card.color} />
                    </View>
                    <Text style={[styles.analyticsValue, { color: card.color }]}>{card.value}</Text>
                    <Text style={styles.analyticsLabel}>{card.label}</Text>
                  </View>
                ))}
              </View>

              {/* Bus Load Summary */}
              <View style={styles.loadCard}>
                <Text style={styles.loadTitle}>Bus Load Summary</Text>
                <View style={styles.loadRow}>
                  <LoadPill label="Empty" value={analytics.busesByLoad?.empty || 0} color="#16A34A" bg="#DCFCE7" />
                  <LoadPill label="Half" value={analytics.busesByLoad?.half || 0} color="#854D0E" bg="#FEF9C3" />
                  <LoadPill label="Full" value={analytics.busesByLoad?.full || 0} color="#991B1B" bg="#FEE2E2" />
                </View>
              </View>

              {/* Quick bus list */}
              <Text style={[styles.sectionTitle, { marginHorizontal: 20, marginTop: 16 }]}>All Buses</Text>
              {busRows.length === 0 ? (
                <EmptyState icon="bus-outline" message="No buses registered yet." />
              ) : (
                <View style={{ marginHorizontal: 16, marginBottom: 24 }}>
                  {busRows.map((bus) => (
                    <BusCard key={String(bus.id)} bus={bus} compact />
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      )}

      {/* ─── DRIVERS TAB ─── */}
      {activeTab === "drivers" && (
        <ScrollView
          style={styles.tabContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={driversLoading} onRefresh={fetchDrivers} tintColor="#0891B2" />
          }
        >
          <View style={styles.sectionRow}>
            <Text style={styles.sectionTitle}>Drivers & Buses</Text>
            <TouchableOpacity onPress={fetchDrivers} style={styles.refreshPill}>
              <Ionicons name="refresh-outline" size={14} color="#0891B2" />
              <Text style={styles.refreshPillText}>Refresh</Text>
            </TouchableOpacity>
          </View>

          {driversLoading ? (
            <ActivityIndicator color="#0891B2" style={{ marginTop: 30 }} />
          ) : drivers.length === 0 ? (
            <EmptyState icon="bus-outline" message="No drivers registered yet." />
          ) : (
            <View style={{ marginHorizontal: 16, marginBottom: 24 }}>
              {drivers.map((driver) => (
                <View key={String(driver.id)} style={styles.driverCard}>
                  {/* Card Header */}
                  <View style={styles.driverCardHeader}>
                    <View style={styles.driverIconBox}>
                      <Ionicons name="bus" size={22} color="#0891B2" />
                    </View>
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={styles.driverBusId}>{driver.busId}</Text>
                      <Text style={styles.driverRoute}>
                        {driver.route?.from || "—"} → {driver.route?.to || "—"}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      {/* Online badge */}
                      <View style={[styles.chip, driver.isOnline ? styles.chipGreen : styles.chipGray]}>
                        <View style={[styles.chipDot, { backgroundColor: driver.isOnline ? "#16A34A" : "#9CA3AF" }]} />
                        <Text style={[styles.chipText, { color: driver.isOnline ? "#166534" : "#374151" }]}>
                          {driver.isOnline ? "Online" : "Offline"}
                        </Text>
                      </View>
                      {/* Load badge */}
                      <View style={[styles.chip, { backgroundColor: busBadge(driver.status).bg }]}>
                        <Text style={[styles.chipText, { color: busBadge(driver.status).text }]}>
                          {driver.status}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* Details Grid */}
                  <View style={styles.driverDetailsGrid}>
                    <DetailItem icon="people-outline" label="Capacity" value={driver.busCapacity + " seats"} />
                    <DetailItem icon="map-outline" label="Distance" value={driver.routeDistanceKm ? driver.routeDistanceKm.toFixed(1) + " km" : "—"} />
                    <DetailItem icon="navigate-outline" label="From" value={driver.route?.from || "—"} />
                    <DetailItem icon="flag-outline" label="To" value={driver.route?.to || "—"} />
                    <DetailItem icon="location-outline" label="Live GPS" value={driver.liveLocation?.lat ? `${driver.liveLocation.lat.toFixed(4)}, ${driver.liveLocation.lng.toFixed(4)}` : "No GPS"} />
                    <DetailItem icon="calendar-outline" label="Registered" value={formatDate(driver.createdAt)} />
                  </View>

                  {/* Actions */}
                  <View style={styles.driverCardActions}>
                    <TouchableOpacity
                      style={styles.viewDetailBtn}
                      onPress={() => setSelectedDriver(driver)}
                    >
                      <Ionicons name="eye-outline" size={15} color="#0891B2" />
                      <Text style={styles.viewDetailBtnText}>View Details</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.deleteDriverBtn, deletingDriverKey === String(driver.id) && { opacity: 0.6 }]}
                      onPress={() => confirmDeleteDriver(driver)}
                      disabled={deletingDriverKey === String(driver.id)}
                    >
                      {deletingDriverKey === String(driver.id) ? (
                        <ActivityIndicator size="small" color="#DC2626" />
                      ) : (
                        <>
                          <Ionicons name="trash-outline" size={15} color="#DC2626" />
                          <Text style={styles.deleteDriverBtnText}>Delete</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {/* ─── TRANSACTIONS TAB ─── */}
      {activeTab === "transactions" && (
        <View style={{ flex: 1 }}>
          {/* Summary Banner */}
          <LinearGradient colors={["#0891B2", "#0e7490"]} style={styles.txSummaryBanner}>
            <View style={styles.txSummaryItem}>
              <Text style={styles.txSummaryValue}>{txSummary.paidCount}</Text>
              <Text style={styles.txSummaryLabel}>Paid Transactions</Text>
            </View>
            <View style={styles.txSummaryDivider} />
            <View style={styles.txSummaryItem}>
              <Text style={styles.txSummaryValue}>PKR {txSummary.paidTotalPKR}</Text>
              <Text style={styles.txSummaryLabel}>Total Revenue</Text>
            </View>
          </LinearGradient>

          {/* ── FIXED: Filter Pills ── */}
          <View style={styles.filterBarWrapper}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterContent}
            >
              {TX_FILTERS.map((f) => {
                const active = txFilter === f;
                // Assign a dot color to each filter for visual flair
                const dotColors = {
                  all: "#0891B2",
                  paid: "#16A34A",
                  pending: "#D97706",
                  unpaid: "#6B7280",
                  failed: "#DC2626",
                };
                return (
                  <TouchableOpacity
                    key={f}
                    style={[
                      styles.filterPill,
                      active && { backgroundColor: dotColors[f], borderColor: dotColors[f] },
                    ]}
                    onPress={() => setTxFilter(f)}
                    activeOpacity={0.75}
                  >
                    {/* Colored dot on inactive, none on active */}
                    {!active && (
                      <View style={[styles.filterDot, { backgroundColor: dotColors[f] }]} />
                    )}
                    <Text
                      style={[
                        styles.filterPillText,
                        active && styles.filterPillTextActive,
                      ]}
                    >
                      {f.charAt(0).toUpperCase() + f.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {/* Refresh button pill */}
              <TouchableOpacity
                style={styles.filterRefreshPill}
                onPress={() => fetchTransactions(txFilter)}
                activeOpacity={0.75}
              >
                <Ionicons name="refresh-outline" size={14} color="#0891B2" />
              </TouchableOpacity>
            </ScrollView>
          </View>

          {/* Transactions List */}
          <ScrollView
            style={styles.tabContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl refreshing={txLoading} onRefresh={() => fetchTransactions(txFilter)} tintColor="#0891B2" />
            }
          >
            {txLoading ? (
              <ActivityIndicator color="#0891B2" style={{ marginTop: 30 }} />
            ) : transactions.length === 0 ? (
              <EmptyState icon="card-outline" message="No transactions found." />
            ) : (
              <View style={{ marginHorizontal: 16, marginBottom: 24 }}>
                {transactions.map((tx) => {
                  const badge = paymentBadge(tx.paymentStatus);
                  return (
                    <TouchableOpacity
                      key={String(tx.id)}
                      style={styles.txCard}
                      onPress={() => setSelectedTx(tx)}
                      activeOpacity={0.85}
                    >
                      <View style={styles.txCardTop}>
                        <View style={styles.txAvatarBox}>
                          <Ionicons name="person-circle-outline" size={28} color="#0891B2" />
                        </View>
                        <View style={{ flex: 1, marginLeft: 10 }}>
                          <Text style={styles.txPassengerName}>{tx.passengerName}</Text>
                          <Text style={styles.txBusId}>Bus: {tx.busId}</Text>
                        </View>
                        <View style={[styles.txBadge, { backgroundColor: badge.bg }]}>
                          <Text style={[styles.txBadgeText, { color: badge.text }]}>{badge.label}</Text>
                        </View>
                      </View>

                      <View style={styles.txCardMid}>
                        <TxInfoItem icon="card-outline" label="Total" value={formatCurrency(tx.amountTotal, tx.currency)} bold />
                        <TxInfoItem icon="people-outline" label="Seats" value={String(tx.seatsRequested)} />
                        <TxInfoItem icon="speedometer-outline" label="Distance" value={tx.distanceKm ? tx.distanceKm.toFixed(1) + " km" : "—"} />
                      </View>

                      <View style={styles.txCardBottom}>
                        <Text style={styles.txDate}>
                          {tx.paymentStatus === "paid" ? `Paid: ${formatDateTime(tx.paidAt)}` : `Created: ${formatDateTime(tx.createdAt)}`}
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </View>
      )}

      {/* ─── LOCATIONS TAB ─── */}
      {activeTab === "locations" && (
        <ScrollView
          style={styles.tabContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl refreshing={overviewLoading} onRefresh={fetchOverview} tintColor="#0891B2" />
          }
        >
          {/* From Locations */}
          <View style={styles.locationSection}>
            <View style={styles.locationSectionHeader}>
              <View style={styles.locationSectionIconBox}>
                <Ionicons name="navigate-circle-outline" size={18} color="#0891B2" />
              </View>
              <Text style={styles.locationSectionTitle}>From Locations</Text>
            </View>
            <LocationForm
              form={fromForm}
              setForm={setFromForm}
              onSubmit={() => createLocation("from")}
              loading={submittingFrom}
              submitText="Add From Location"
              accentColor="#0891B2"
            />
            <Text style={styles.locationListHeading}>
              Existing ({fromLocations.length})
            </Text>
            {fromLocations.length === 0 ? (
              <Text style={styles.emptyText}>No from locations yet.</Text>
            ) : (
              fromLocations.map((item) => (
                <LocationRow
                  key={item.id || item._id}
                  item={item}
                  deletingKey={deletingLocKey}
                  type="from"
                  onDelete={deleteLocation}
                />
              ))
            )}
          </View>

          {/* To Locations */}
          <View style={[styles.locationSection, { marginBottom: 32 }]}>
            <View style={styles.locationSectionHeader}>
              <View style={[styles.locationSectionIconBox, { backgroundColor: "#FFF7ED" }]}>
                <Ionicons name="flag-outline" size={18} color="#EA580C" />
              </View>
              <Text style={styles.locationSectionTitle}>To Locations</Text>
            </View>
            <LocationForm
              form={toForm}
              setForm={setToForm}
              onSubmit={() => createLocation("to")}
              loading={submittingTo}
              submitText="Add To Location"
              accentColor="#EA580C"
            />
            <Text style={styles.locationListHeading}>
              Existing ({toLocations.length})
            </Text>
            {toLocations.length === 0 ? (
              <Text style={styles.emptyText}>No to locations yet.</Text>
            ) : (
              toLocations.map((item) => (
                <LocationRow
                  key={item.id || item._id}
                  item={item}
                  deletingKey={deletingLocKey}
                  type="to"
                  onDelete={deleteLocation}
                />
              ))
            )}
          </View>
        </ScrollView>
      )}

      {/* ─── Driver Detail Modal ─── */}
      <Modal
        visible={!!selectedDriver}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedDriver(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <LinearGradient colors={["#0f2027", "#203a43"]} style={styles.modalHeaderGrad}>
              <Ionicons name="bus" size={28} color="#38BDF8" />
              <Text style={styles.modalHeaderTitle}>{selectedDriver?.busId || "Bus Details"}</Text>
              <TouchableOpacity onPress={() => setSelectedDriver(null)} style={styles.modalCloseBtn}>
                <Ionicons name="close-outline" size={22} color="#fff" />
              </TouchableOpacity>
            </LinearGradient>
            <ScrollView style={{ padding: 16 }}>
              <ModalDetailRow label="Bus ID" value={selectedDriver?.busId} />
              <ModalDetailRow label="Capacity" value={`${selectedDriver?.busCapacity} seats`} />
              <ModalDetailRow label="Status" value={selectedDriver?.status} />
              <ModalDetailRow label="Online" value={selectedDriver?.isOnline ? "Yes" : "No"} />
              <ModalDetailRow label="From" value={selectedDriver?.route?.from} />
              <ModalDetailRow label="To" value={selectedDriver?.route?.to} />
              <ModalDetailRow label="From Lat/Lng" value={selectedDriver?.route?.fromLat ? `${selectedDriver.route.fromLat}, ${selectedDriver.route.fromLng}` : "—"} />
              <ModalDetailRow label="To Lat/Lng" value={selectedDriver?.route?.toLat ? `${selectedDriver.route.toLat}, ${selectedDriver.route.toLng}` : "—"} />
              <ModalDetailRow label="Route Distance" value={selectedDriver?.routeDistanceKm ? selectedDriver.routeDistanceKm.toFixed(2) + " km" : "—"} />
              <ModalDetailRow label="Live Location" value={selectedDriver?.liveLocation?.lat ? `${selectedDriver.liveLocation.lat.toFixed(5)}, ${selectedDriver.liveLocation.lng.toFixed(5)}` : "No live GPS"} />
              <ModalDetailRow label="GPS Updated" value={formatDateTime(selectedDriver?.liveLocationUpdatedAt)} />
              <ModalDetailRow label="Registered" value={formatDateTime(selectedDriver?.createdAt)} />

              <TouchableOpacity
                style={styles.modalDeleteBtn}
                onPress={() => {
                  setSelectedDriver(null);
                  setTimeout(() => confirmDeleteDriver(selectedDriver), 300);
                }}
              >
                <Ionicons name="trash-outline" size={16} color="#fff" />
                <Text style={styles.modalDeleteBtnText}>Delete This Bus</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setSelectedDriver(null)}>
                <Text style={styles.modalCancelBtnText}>Close</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ─── Transaction Detail Modal ─── */}
      <Modal
        visible={!!selectedTx}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedTx(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <LinearGradient colors={["#0e7490", "#0891B2"]} style={styles.modalHeaderGrad}>
              <Ionicons name="receipt-outline" size={24} color="#fff" />
              <Text style={styles.modalHeaderTitle}>Transaction Detail</Text>
              <TouchableOpacity onPress={() => setSelectedTx(null)} style={styles.modalCloseBtn}>
                <Ionicons name="close-outline" size={22} color="#fff" />
              </TouchableOpacity>
            </LinearGradient>
            <ScrollView style={{ padding: 16 }}>
              {selectedTx && (() => {
                const badge = paymentBadge(selectedTx.paymentStatus);
                return (
                  <>
                    <View style={[styles.txModalBadge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.txModalBadgeText, { color: badge.text }]}>
                        {badge.label}
                      </Text>
                    </View>
                    <ModalDetailRow label="Passenger" value={selectedTx.passengerName} />
                    <ModalDetailRow label="Bus ID" value={selectedTx.busId} />
                    <ModalDetailRow label="Seats" value={String(selectedTx.seatsRequested)} />
                    <ModalDetailRow label="Total Amount" value={formatCurrency(selectedTx.amountTotal, selectedTx.currency)} />
                    <ModalDetailRow label="Per Seat" value={formatCurrency(selectedTx.amountPerSeat, selectedTx.currency)} />
                    <ModalDetailRow label="Distance" value={selectedTx.distanceKm ? selectedTx.distanceKm.toFixed(2) + " km" : "—"} />
                    <ModalDetailRow label="Payment Status" value={selectedTx.paymentStatus} />
                    <ModalDetailRow label="Request Status" value={selectedTx.requestStatus} />
                    <ModalDetailRow label="Pickup" value={selectedTx.pickupLabel || "—"} />
                    <ModalDetailRow label="Destination" value={selectedTx.destinationLabel || "—"} />
                    <ModalDetailRow label="Paid At" value={formatDateTime(selectedTx.paidAt)} />
                    <ModalDetailRow label="Created At" value={formatDateTime(selectedTx.createdAt)} />
                    {selectedTx.stripeSessionId && (
                      <ModalDetailRow label="Stripe Session" value={selectedTx.stripeSessionId} />
                    )}
                  </>
                );
              })()}
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setSelectedTx(null)}>
                <Text style={styles.modalCancelBtnText}>Close</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function BusCard({ bus, compact }) {
  const badge = busBadge(bus.status);
  return (
    <View style={styles.busCard}>
      <View style={{ flex: 1 }}>
        <Text style={styles.busCardId}>{bus.busId}</Text>
        <Text style={styles.busCardRoute}>
          {bus.route?.from || "?"} → {bus.route?.to || "?"}
        </Text>
        <Text style={styles.busCardMeta}>Capacity: {bus.busCapacity} seats</Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: 4 }}>
        <View style={[styles.chip, bus.isOnline ? styles.chipGreen : styles.chipGray]}>
          <View style={[styles.chipDot, { backgroundColor: bus.isOnline ? "#16A34A" : "#9CA3AF" }]} />
          <Text style={[styles.chipText, { color: bus.isOnline ? "#166534" : "#374151" }]}>
            {bus.isOnline ? "On Duty" : "Offline"}
          </Text>
        </View>
        <View style={[styles.chip, { backgroundColor: badge.bg }]}>
          <Text style={[styles.chipText, { color: badge.text }]}>{bus.status}</Text>
        </View>
      </View>
    </View>
  );
}

function LoadPill({ label, value, color, bg }) {
  return (
    <View style={[styles.loadPill, { backgroundColor: bg }]}>
      <Text style={[styles.loadPillValue, { color }]}>{value}</Text>
      <Text style={[styles.loadPillLabel, { color }]}>{label}</Text>
    </View>
  );
}

function DetailItem({ icon, label, value }) {
  return (
    <View style={styles.detailItem}>
      <Ionicons name={icon} size={13} color="#6B7280" />
      <View style={{ marginLeft: 6 }}>
        <Text style={styles.detailLabel}>{label}</Text>
        <Text style={styles.detailValue}>{value || "—"}</Text>
      </View>
    </View>
  );
}

function TxInfoItem({ icon, label, value, bold }) {
  return (
    <View style={styles.txInfoItem}>
      <Ionicons name={icon} size={13} color="#6B7280" />
      <View style={{ marginLeft: 4 }}>
        <Text style={styles.txInfoLabel}>{label}</Text>
        <Text style={[styles.txInfoValue, bold && { color: "#0891B2", fontWeight: "800" }]}>{value}</Text>
      </View>
    </View>
  );
}

function ModalDetailRow({ label, value }) {
  return (
    <View style={styles.modalDetailRow}>
      <Text style={styles.modalDetailLabel}>{label}</Text>
      <Text style={styles.modalDetailValue}>{value || "—"}</Text>
    </View>
  );
}

function EmptyState({ icon, message }) {
  return (
    <View style={styles.emptyState}>
      <View style={styles.emptyStateIconBox}>
        <Ionicons name={icon} size={36} color="#D1D5DB" />
      </View>
      <Text style={styles.emptyStateText}>{message}</Text>
    </View>
  );
}

function LocationForm({ form, setForm, onSubmit, loading, submitText, accentColor }) {
  return (
    <View style={styles.locFormWrap}>
      <TextInput
        style={styles.locInput}
        placeholder="Location Name"
        placeholderTextColor="#9CA3AF"
        value={form.name}
        onChangeText={(text) => setForm((prev) => ({ ...prev, name: text }))}
      />
      <View style={styles.locCoordRow}>
        <TextInput
          style={[styles.locInput, { flex: 1, marginRight: 8 }]}
          placeholder="Latitude"
          placeholderTextColor="#9CA3AF"
          value={form.lat}
          onChangeText={(text) => setForm((prev) => ({ ...prev, lat: toNumberText(text) }))}
          keyboardType="numeric"
        />
        <TextInput
          style={[styles.locInput, { flex: 1 }]}
          placeholder="Longitude"
          placeholderTextColor="#9CA3AF"
          value={form.lng}
          onChangeText={(text) => setForm((prev) => ({ ...prev, lng: toNumberText(text) }))}
          keyboardType="numeric"
        />
      </View>
      <TouchableOpacity
        style={[styles.locSubmitBtn, { backgroundColor: accentColor }, loading && { opacity: 0.7 }]}
        onPress={onSubmit}
        disabled={loading}
      >
        {loading ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <>
            <Ionicons name="add-circle-outline" size={16} color="#fff" />
            <Text style={styles.locSubmitBtnText}>{submitText}</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

function LocationRow({ item, deletingKey, type, onDelete }) {
  const id = getLocationIdentifier(item);
  const isDeleting = deletingKey === `${type}:${id}`;
  return (
    <View style={styles.locRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.locRowName}>{item.name}</Text>
        <Text style={styles.locRowCoords}>{item.lat}, {item.lng}</Text>
      </View>
      <TouchableOpacity
        style={[styles.locDeleteBtn, isDeleting && { opacity: 0.6 }]}
        onPress={() => onDelete(type, id)}
        disabled={isDeleting}
      >
        {isDeleting ? (
          <ActivityIndicator size="small" color="#DC2626" />
        ) : (
          <Ionicons name="trash-outline" size={16} color="#DC2626" />
        )}
      </TouchableOpacity>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F1F5F9" },

  // Header
  header: {
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerLeft: { flex: 1 },
  headerTitle: { color: "#fff", fontWeight: "800", fontSize: 22, letterSpacing: 0.3 },
  headerSubtitle: { color: "#94A3B8", marginTop: 2, fontSize: 13, fontWeight: "500" },
  logoutBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },

  // Tab Bar
  tabBar: {
    flexDirection: "row",
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 10,
    gap: 3,
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabItemActive: {
    borderBottomColor: "#0891B2",
  },
  tabLabel: { fontSize: 10, fontWeight: "600", color: "#9CA3AF" },
  tabLabelActive: { color: "#0891B2" },

  // Content
  tabContent: { flex: 1 },

  // Section headers
  sectionRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginHorizontal: 20,
    marginTop: 16,
    marginBottom: 8,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  refreshPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#E0F2FE",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
  },
  refreshPillText: { fontSize: 12, fontWeight: "700", color: "#0891B2" },

  // Analytics cards
  cardsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginHorizontal: 16,
    gap: 8,
  },
  analyticsCard: {
    width: "31%",
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 12,
    alignItems: "flex-start",
    borderTopWidth: 3,
    elevation: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
  },
  analyticsIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  analyticsValue: { fontSize: 22, fontWeight: "800" },
  analyticsLabel: { marginTop: 3, color: "#64748B", fontSize: 10, fontWeight: "600" },

  // Load card
  loadCard: {
    marginHorizontal: 16,
    marginTop: 12,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 14,
    elevation: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
  },
  loadTitle: { fontWeight: "700", color: "#0F172A", fontSize: 14, marginBottom: 10 },
  loadRow: { flexDirection: "row", gap: 8 },
  loadPill: {
    flex: 1,
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  loadPillValue: { fontSize: 20, fontWeight: "800" },
  loadPillLabel: { fontSize: 11, fontWeight: "600", marginTop: 2 },

  // Bus card (overview compact)
  busCard: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  busCardId: { fontSize: 14, fontWeight: "700", color: "#0F172A" },
  busCardRoute: { color: "#64748B", fontSize: 12, marginTop: 2 },
  busCardMeta: { color: "#94A3B8", fontSize: 11, marginTop: 2 },

  // Status chips
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 20,
  },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { fontSize: 11, fontWeight: "700" },
  chipGreen: { backgroundColor: "#DCFCE7" },
  chipGray: { backgroundColor: "#F3F4F6" },

  // Driver cards
  driverCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    marginBottom: 12,
    overflow: "hidden",
    elevation: 2,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 6,
  },
  driverCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  driverIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: "#E0F2FE",
    alignItems: "center",
    justifyContent: "center",
  },
  driverBusId: { fontSize: 16, fontWeight: "800", color: "#0F172A" },
  driverRoute: { fontSize: 12, color: "#64748B", marginTop: 2 },
  driverDetailsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    padding: 12,
    gap: 10,
  },
  detailItem: {
    width: "47%",
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: "#F8FAFC",
    borderRadius: 8,
    padding: 8,
  },
  detailLabel: { fontSize: 10, color: "#94A3B8", fontWeight: "600" },
  detailValue: { fontSize: 12, color: "#0F172A", fontWeight: "600", marginTop: 1 },
  driverCardActions: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#F1F5F9",
  },
  viewDetailBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 10,
    paddingVertical: 9,
    backgroundColor: "#E0F2FE",
  },
  viewDetailBtnText: { color: "#0891B2", fontWeight: "700", fontSize: 13 },
  deleteDriverBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 10,
    paddingVertical: 9,
    backgroundColor: "#FEE2E2",
    minHeight: 40,
  },
  deleteDriverBtnText: { color: "#DC2626", fontWeight: "700", fontSize: 13 },

  // Transaction summary banner
  txSummaryBanner: {
    flexDirection: "row",
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  txSummaryItem: { flex: 1, alignItems: "center" },
  txSummaryValue: { fontSize: 18, fontWeight: "800", color: "#fff" },
  txSummaryLabel: { fontSize: 11, color: "#BAE6FD", marginTop: 2, fontWeight: "600" },
  txSummaryDivider: { width: 1, height: 36, backgroundColor: "rgba(255,255,255,0.3)", marginHorizontal: 16 },

  // ── FIXED: Filter Bar ──────────────────────────────────────────────────────
  // Wrapper gives the bar a fixed height so pills can't stretch vertically
  filterBarWrapper: {
    height: 52,                          // ← fixed height: pills are ~36px + 8px top/bottom padding
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    justifyContent: "center",
  },
  // contentContainerStyle — keeps children in a single horizontal row, vertically centred
  filterContent: {
    flexDirection: "row",
    alignItems: "center",               // ← THE key fix: prevents vertical stretching
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  // Each pill is a compact, fixed-height button
  filterPill: {
    flexDirection: "row",
    alignItems: "center",
    height: 34,                          // ← explicit height: no vertical growth
    paddingHorizontal: 14,
    borderRadius: 17,                    // ← pill shape tied to height/2
    backgroundColor: "#F1F5F9",
    borderWidth: 1.5,
    borderColor: "#E2E8F0",
    gap: 5,
  },
  filterDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  filterPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#64748B",
    lineHeight: 16,
  },
  filterPillTextActive: {
    color: "#fff",
    fontWeight: "700",
  },
  // Separate refresh icon pill (square-ish, no text)
  filterRefreshPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#E0F2FE",
    borderWidth: 1.5,
    borderColor: "#BAE6FD",
    alignItems: "center",
    justifyContent: "center",
  },
  // ── END FIXED Filter Bar ───────────────────────────────────────────────────

  // Transaction cards
  txCard: {
    backgroundColor: "#fff",
    borderRadius: 16,
    marginBottom: 10,
    padding: 14,
    elevation: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  txCardTop: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  txAvatarBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#E0F2FE",
    alignItems: "center",
    justifyContent: "center",
  },
  txPassengerName: { fontSize: 14, fontWeight: "700", color: "#0F172A" },
  txBusId: { fontSize: 12, color: "#64748B", marginTop: 1 },
  txBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  txBadgeText: { fontSize: 11, fontWeight: "700" },
  txCardMid: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
  },
  txInfoItem: { flexDirection: "row", alignItems: "flex-start" },
  txInfoLabel: { fontSize: 10, color: "#94A3B8", fontWeight: "600" },
  txInfoValue: { fontSize: 12, color: "#0F172A", fontWeight: "600", marginTop: 1 },
  txCardBottom: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  txDate: { fontSize: 11, color: "#94A3B8", fontWeight: "500" },

  // Locations
  locationSection: {
    margin: 16,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 14,
    elevation: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  locationSectionHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  locationSectionIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: "#E0F2FE",
    alignItems: "center",
    justifyContent: "center",
  },
  locationSectionTitle: { fontSize: 15, fontWeight: "700", color: "#0F172A" },
  locationListHeading: {
    marginTop: 14,
    marginBottom: 6,
    fontWeight: "700",
    color: "#374151",
    fontSize: 13,
  },
  locFormWrap: { gap: 8 },
  locInput: {
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0F172A",
  },
  locCoordRow: { flexDirection: "row" },
  locSubmitBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 10,
    paddingVertical: 11,
    marginTop: 4,
  },
  locSubmitBtnText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  locRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F8FAFC",
    borderRadius: 10,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  locRowName: { fontSize: 13, fontWeight: "600", color: "#0F172A" },
  locRowCoords: { fontSize: 11, color: "#94A3B8", marginTop: 1 },
  locDeleteBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#FEE2E2",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },

  // Empty state
  emptyState: { alignItems: "center", paddingVertical: 40 },
  emptyStateIconBox: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: "#F1F5F9",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  emptyStateText: { color: "#94A3B8", fontWeight: "600", fontSize: 14 },
  emptyText: { color: "#94A3B8", fontWeight: "600", fontSize: 13, marginTop: 6 },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: "85%",
    overflow: "hidden",
  },
  modalHeaderGrad: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 16,
    paddingTop: 18,
  },
  modalHeaderTitle: { flex: 1, fontSize: 17, fontWeight: "700", color: "#fff" },
  modalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  modalDetailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  modalDetailLabel: { fontSize: 13, color: "#94A3B8", fontWeight: "600", flex: 1 },
  modalDetailValue: { fontSize: 13, color: "#0F172A", fontWeight: "600", flex: 1.5, textAlign: "right" },
  modalDeleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#DC2626",
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 16,
  },
  modalDeleteBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  modalCancelBtn: {
    alignItems: "center",
    paddingVertical: 12,
    marginTop: 8,
    marginBottom: 6,
  },
  modalCancelBtnText: { color: "#64748B", fontWeight: "700", fontSize: 14 },

  // Tx modal
  txModalBadge: {
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 12,
  },
  txModalBadgeText: { fontWeight: "700", fontSize: 13 },
});