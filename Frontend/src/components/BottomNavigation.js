import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const BottomNavigation = ({ activeTab, setActiveTab }) => {
  return (
    <View style={styles.bottomNav}>
      <TouchableOpacity
        style={styles.navItem}
        onPress={() => setActiveTab('Home')}
      >
        <Ionicons
          name="home"
          size={24}
          color={activeTab === 'Home' ? '#3B82F6' : '#9CA3AF'}
        />
        <Text
          style={[
            styles.navText,
            activeTab === 'Home' && styles.navTextActive,
          ]}
        >
          Home
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.navItem}
        onPress={() => setActiveTab('Tickets')}
      >
        <Ionicons
          name="ticket-outline"
          size={24}
          color={activeTab === 'Tickets' ? '#3B82F6' : '#9CA3AF'}
        />
        <Text
          style={[
            styles.navText,
            activeTab === 'Tickets' && styles.navTextActive,
          ]}
        >
          Tickets
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.navItem}
        onPress={() => setActiveTab('Alerts')}
      >
        <Ionicons
          name="notifications-outline"
          size={24}
          color={activeTab === 'Alerts' ? '#3B82F6' : '#9CA3AF'}
        />
        <Text
          style={[
            styles.navText,
            activeTab === 'Alerts' && styles.navTextActive,
          ]}
        >
          Alerts
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.navItem}
        onPress={() => setActiveTab('Profile')}
      >
        <Ionicons
          name="person-outline"
          size={24}
          color={activeTab === 'Profile' ? '#3B82F6' : '#9CA3AF'}
        />
        <Text
          style={[
            styles.navText,
            activeTab === 'Profile' && styles.navTextActive,
          ]}
        >
          Profile
        </Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    paddingBottom: 20,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navText: {
    fontSize: 12,
    color: '#9CA3AF',
    marginTop: 4,
  },
  navTextActive: {
    color: '#3B82F6',
    fontWeight: '600',
  },
});

export default BottomNavigation;