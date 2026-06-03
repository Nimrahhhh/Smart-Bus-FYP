import React from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";

import SplashScreen from "../src/screens/SplashScreen";
import SignupScreen from "../src/screens/SignupScreen";
import LoginScreen from "../src/screens/LoginScreen";
import DriverDashboard from "../src/screens/DriverDashboard";
import AdminDashboard from "../src/screens/AdminDashboard";
import UpdateBusSetup from "../src/screens/UpdateBusSetup";
import MainLayout from "../src/components/MainLayout";

const Stack = createNativeStackNavigator();

export default function App() {
  return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Splash" component={SplashScreen} />
        <Stack.Screen name="Signup" component={SignupScreen} />
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="DriverDashboard" component={DriverDashboard} />
        <Stack.Screen name="AdminDashboard" component={AdminDashboard} />
        <Stack.Screen name="UpdateBusSetup" component={UpdateBusSetup} />
        <Stack.Screen name="Main" component={MainLayout} />
      </Stack.Navigator>
  );
}
