import React, { useState } from "react";
import { SafeAreaView, StatusBar, StyleSheet } from "react-native";

import HomeScreen from "../screens/HomeScreen";
import TicketsScreen from "../screens/TicketsScreen";
import ProfileScreen from "../screens/ProfileScreen.js";
import AlertScreen from "../screens/AlertScreen";
import BottomNavigation from "./BottomNavigation";

export default function MainLayout() {
  const [activeTab, setActiveTab] = useState("Home");

  const renderScreen = () => {
    switch (activeTab) {
      case "Home":
        return <HomeScreen />;
      case "Tickets":
        return <TicketsScreen />;
      case "Profile":
        return <ProfileScreen />;
      case "Alerts":
        return <AlertScreen />;
      default:
        return <HomeScreen />;
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" />
      {renderScreen()}
      <BottomNavigation
        activeTab={activeTab}
        setActiveTab={setActiveTab}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F3F4F6",
  },
});
