import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Image,
  Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PICKUP_BASE_URL } from "../config/api";

const TICKETS_URL = `${PICKUP_BASE_URL}/passenger/tickets`;

const formatTime = (value) => {
  if (!value) return "--";
  const d = new Date(value);
  return d.toLocaleString();
};

const formatMinorAmount = (amount, currency = "pkr") => {
  const cents = Number(amount);
  if (!Number.isFinite(cents)) return "--";
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: String(currency || "pkr").toUpperCase(),
    }).format(cents / 100);
  } catch (_e) {
    return `${(cents / 100).toFixed(2)} ${String(currency || "pkr").toUpperCase()}`;
  }
};

const badgeByTicketStatus = (status) => {
  if (status === "boarded") {
    return { bg: "#DCFCE7", text: "#166534", label: "Boarded" };
  }
  return { bg: "#DBEAFE", text: "#1E40AF", label: "Active" };
};

const TicketCard = ({ ticket, onPress }) => {
  const badge = badgeByTicketStatus(ticket?.ticket?.status);
  return (
    <TouchableOpacity style={styles.ticketCard} onPress={() => onPress(ticket)}>
      <View style={styles.ticketHeader}>
        <View style={styles.ticketLeft}>
          <View style={styles.ticketIconContainer}>
            <Ionicons name="qr-code-outline" size={24} color="#3B82F6" />
          </View>
          <View>
            <Text style={styles.ticketBusId}>Bus {ticket.busId}</Text>
            <Text style={styles.ticketNumber}>{ticket?.ticket?.number || "Ticket Pending"}</Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={20} color="#9CA3AF" />
      </View>

      <View style={styles.ticketRoute}>
        <View style={styles.routeItem}>
          <View style={styles.blueDot} />
          <Text style={styles.routeText}>{ticket.pickupLocation?.label || "Live Stop"}</Text>
        </View>
        <View style={styles.routeItem}>
          <View style={styles.greenDot} />
          <Text style={styles.routeText}>{ticket.passengerName}</Text>
        </View>
      </View>

      <View style={styles.ticketFooter}>
        <View style={styles.ticketInfo}>
          <Ionicons name="people-outline" size={16} color="#6B7280" />
          <Text style={styles.ticketInfoText}>{ticket.seatsRequested} seat(s)</Text>
        </View>
        <View style={styles.ticketInfo}>
          <Ionicons name="card-outline" size={16} color="#6B7280" />
          <Text style={styles.ticketInfoText}>
            {formatMinorAmount(ticket?.payment?.amountTotal, ticket?.payment?.currency)}
          </Text>
        </View>
        <View style={[styles.ticketStatusBadge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.ticketStatusText, { color: badge.text }]}>{badge.label}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
};

const TicketsScreen = () => {
  const [ticketTab, setTicketTab] = useState("active");
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedTicket, setSelectedTicket] = useState(null);

  const fetchTickets = async (tab) => {
    try {
      setLoading(true);
      setError("");
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        setError("Please login to view tickets.");
        setTickets([]);
        return;
      }

      const res = await fetch(`${TICKETS_URL}?tab=${tab}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "Failed to fetch tickets");
        setTickets([]);
        return;
      }

      setTickets(Array.isArray(data.data) ? data.data : []);
    } catch (fetchError) {
      setError(fetchError.message || "Failed to fetch tickets");
      setTickets([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTickets(ticketTab);
  }, [ticketTab]);

  return (
    <View style={styles.container}>
      <LinearGradient colors={["#0072ff", "#00c6a2"]} style={styles.header}>
        <Text style={styles.headerTitle}>My E-Tickets</Text>
        <Text style={styles.headerSubtitle}>Stripe paid tickets with QR boarding pass</Text>
      </LinearGradient>

      <View style={styles.ticketTabsContainer}>
        <TouchableOpacity
          style={[styles.ticketTab, ticketTab === "active" && styles.ticketTabActive]}
          onPress={() => setTicketTab("active")}
        >
          <Text style={[styles.ticketTabText, ticketTab === "active" && styles.ticketTabTextActive]}>
            Active
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.ticketTab, ticketTab === "past" && styles.ticketTabActive]}
          onPress={() => setTicketTab("past")}
        >
          <Text style={[styles.ticketTabText, ticketTab === "past" && styles.ticketTabTextActive]}>Past</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.ticketsList} showsVerticalScrollIndicator={false}>
        <TouchableOpacity onPress={() => fetchTickets(ticketTab)} style={styles.refreshBtn}>
          <Text style={styles.refreshBtnText}>Refresh</Text>
        </TouchableOpacity>

        {loading ? (
          <ActivityIndicator size="small" color="#2563EB" />
        ) : error ? (
          <Text style={styles.errorText}>{error}</Text>
        ) : tickets.length === 0 ? (
          <Text style={styles.emptyText}>No {ticketTab} tickets found.</Text>
        ) : (
          tickets.map((ticket) => <TicketCard key={ticket.id || ticket._id} ticket={ticket} onPress={setSelectedTicket} />)
        )}
      </ScrollView>

      <Modal visible={!!selectedTicket} transparent animationType="slide" onRequestClose={() => setSelectedTicket(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Digital E-Ticket</Text>
            <Text style={styles.modalSubTitle}>Ticket {selectedTicket?.ticket?.number || "--"}</Text>

            {selectedTicket?.ticket?.qrCodeDataUrl ? (
              <Image source={{ uri: selectedTicket.ticket.qrCodeDataUrl }} style={styles.qrImage} resizeMode="contain" />
            ) : (
              <Text style={styles.errorText}>QR code not available.</Text>
            )}

            <Text style={styles.metaText}>Bus: {selectedTicket?.busId || "--"}</Text>
            <Text style={styles.metaText}>Passenger: {selectedTicket?.passengerName || "--"}</Text>
            <Text style={styles.metaText}>Seats: {selectedTicket?.seatsRequested || 0}</Text>
            <Text style={styles.metaText}>Issued: {formatTime(selectedTicket?.ticket?.issuedAt)}</Text>
            <Text style={styles.metaText}>Paid: {formatTime(selectedTicket?.payment?.paidAt)}</Text>

            <TouchableOpacity style={styles.closeBtn} onPress={() => setSelectedTicket(null)}>
              <Text style={styles.closeBtnText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F3F4F6",
  },
  header: {
    padding: 24,
    paddingTop: 50,
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#fff",
  },
  headerSubtitle: {
    fontSize: 14,
    color: "#E0F2FE",
    marginTop: 4,
  },
  ticketTabsContainer: {
    flexDirection: "row",
    backgroundColor: "#E5E7EB",
    marginHorizontal: 20,
    marginTop: -20,
    borderRadius: 12,
    padding: 4,
  },
  ticketTab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: "center",
    borderRadius: 10,
  },
  ticketTabActive: {
    backgroundColor: "#FFFFFF",
  },
  ticketTabText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#6B7280",
  },
  ticketTabTextActive: {
    color: "#1F2937",
  },
  ticketsList: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 100,
  },
  refreshBtn: {
    alignSelf: "flex-end",
    backgroundColor: "#E0E7FF",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 10,
  },
  refreshBtnText: { color: "#1E40AF", fontWeight: "700", fontSize: 12 },
  ticketCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  ticketHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  ticketLeft: {
    flexDirection: "row",
    alignItems: "center",
  },
  ticketIconContainer: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#EFF6FF",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  ticketBusId: {
    fontSize: 16,
    fontWeight: "700",
    color: "#1F2937",
  },
  ticketNumber: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 2,
  },
  ticketRoute: {
    marginBottom: 12,
  },
  routeItem: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  blueDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#3B82F6",
    marginRight: 10,
  },
  greenDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#10B981",
    marginRight: 10,
  },
  routeText: {
    fontSize: 14,
    color: "#1F2937",
  },
  ticketFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  ticketInfo: {
    flexDirection: "row",
    alignItems: "center",
  },
  ticketInfoText: {
    fontSize: 12,
    color: "#6B7280",
    marginLeft: 4,
  },
  ticketStatusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  ticketStatusText: {
    fontSize: 12,
    fontWeight: "600",
  },
  emptyText: {
    color: "#6B7280",
    fontWeight: "600",
    marginTop: 20,
    textAlign: "center",
  },
  errorText: {
    color: "#DC2626",
    fontWeight: "600",
    marginTop: 20,
    textAlign: "center",
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(17,24,39,0.4)",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 18,
  },
  modalTitle: { fontSize: 20, fontWeight: "700", color: "#111827" },
  modalSubTitle: { color: "#6B7280", marginTop: 4, marginBottom: 12 },
  qrImage: {
    width: 230,
    height: 230,
    alignSelf: "center",
    borderRadius: 12,
    marginBottom: 10,
    backgroundColor: "#F3F4F6",
  },
  metaText: { color: "#374151", marginTop: 3, fontSize: 12 },
  closeBtn: {
    backgroundColor: "#2563EB",
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 11,
    marginTop: 14,
  },
  closeBtnText: { color: "#fff", fontWeight: "700" },
});

export default TicketsScreen;
