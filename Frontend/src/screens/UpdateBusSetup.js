import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  StatusBar,
  ActivityIndicator,
  Alert,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { DRIVER_BASE_URL, LOCATION_BASE_URL } from "../config/api";

const normalizeStoredId = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    return raw.slice(1, -1).trim();
  }
  return raw;
};

const UpdateBusSetup = () => {
  const [currentStep, setCurrentStep] = useState(1);
  const [busid, setBusid] = useState('');
  const [busCapacity, setBusCapacity] = useState('');
  const [selectedDestinationLocation, setSelectedDestinationLocation] = useState(null);
  const [selectedStartLocation, setSelectedStartLocation] = useState(null);
  const [errors, setErrors] = useState({});
const navigation = useNavigation();

  // Dynamic lists fetched from backend
  const [startLocations, setStartLocations] = useState([]);
  const [destinationLocations, setDestinationLocations] = useState([]);
  const [loadingLocations, setLoadingLocations] = useState(false);
  const [locationsError, setLocationsError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // If the driver already exists in backend, we store its id here and use PATCH
  const [driverId, setDriverId] = useState(null);
  const [loadingDriver, setLoadingDriver] = useState(false);
  // If the stored driver has embedded route objects (no ids), keep them pending and map to ids after locations load
  const [pendingFromObj, setPendingFromObj] = useState(null);
  const [pendingToObj, setPendingToObj] = useState(null);

  const fetchLocations = async () => {
    setLoadingLocations(true);
    setLocationsError(null);
    try {
      const token = await AsyncStorage.getItem('accessToken');
      if (!token) {
        setLocationsError('Not logged in — please log in');
        setLoadingLocations(false);
        return;
      }

      const [fromRes, toRes] = await Promise.all([
        fetch(`${LOCATION_BASE_URL}/from`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${LOCATION_BASE_URL}/to`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);

      if (fromRes.status === 401 || toRes.status === 401) {
        setLocationsError('Authentication required — please log in');
        setLoadingLocations(false);
        return;
      }

      if (!fromRes.ok || !toRes.ok) {
        const fromText = await fromRes.text();
        const toText = await toRes.text();
        const message = `Failed to fetch locations: ${fromRes.status} ${toRes.status} ${fromText || ''} ${toText || ''}`;
        throw new Error(message);
      }

      const fromData = await fromRes.json();
      const toData = await toRes.json();

      const extractArray = (resp) => {
        if (Array.isArray(resp)) return resp;
        if (resp && Array.isArray(resp.data)) return resp.data;
        if (resp && Array.isArray(resp.locations)) return resp.locations;
        // some APIs return wrapped in result or payload
        if (resp && resp.result && Array.isArray(resp.result)) return resp.result;
        if (resp && resp.result && Array.isArray(resp.result.data)) return resp.result.data;
        return [];
      };

      // Normalize and preserve lat/lng so we can match embedded route objects to actual location ids later
      const normalize = (arr) =>
        Array.isArray(arr)
          ? arr.map((item, idx) => ({
              id: item.id ?? item._id ?? idx + 1,
              name: item.name ?? item.location ?? item.title ?? `Location ${idx + 1}`,
              lat: item.lat ?? item.latitude ?? item.lat ?? null,
              lng: item.lng ?? item.longitude ?? item.lng ?? null,
            }))
          : [];

      setStartLocations(normalize(extractArray(fromData)));
      setDestinationLocations(normalize(extractArray(toData)));
    } catch (err) {
      setLocationsError(err.message || 'Error fetching locations');
    } finally {
      setLoadingLocations(false);
    }
  };

  useEffect(() => {
    fetchLocations();
  }, []);

  // When the locations lists load, try to match any pending embedded route objects to the corresponding location id
  useEffect(() => {
    if ((pendingFromObj || pendingToObj) && (startLocations.length || destinationLocations.length)) {
      if (pendingFromObj && startLocations.length) {
        const match = startLocations.find((l) => {
          // match by name and coordinates (if available)
          if (!l.name || !pendingFromObj.name) return false;
          const sameName = l.name.trim().toLowerCase() === String(pendingFromObj.name).trim().toLowerCase();
          const latMatch = (l.lat == null || pendingFromObj.lat == null) ? true : Math.abs((l.lat || 0) - (pendingFromObj.lat || 0)) < 0.0001;
          const lngMatch = (l.lng == null || pendingFromObj.lng == null) ? true : Math.abs((l.lng || 0) - (pendingFromObj.lng || 0)) < 0.0001;
          return sameName && latMatch && lngMatch;
        });
        if (match) {
          setSelectedStartLocation(match.id);
          setPendingFromObj(null);
        }
      }

      if (pendingToObj && destinationLocations.length) {
        const match = destinationLocations.find((l) => {
          if (!l.name || !pendingToObj.name) return false;
          const sameName = l.name.trim().toLowerCase() === String(pendingToObj.name).trim().toLowerCase();
          const latMatch = (l.lat == null || pendingToObj.lat == null) ? true : Math.abs((l.lat || 0) - (pendingToObj.lat || 0)) < 0.0001;
          const lngMatch = (l.lng == null || pendingToObj.lng == null) ? true : Math.abs((l.lng || 0) - (pendingToObj.lng || 0)) < 0.0001;
          return sameName && latMatch && lngMatch;
        });
        if (match) {
          setSelectedDestinationLocation(match.id);
          setPendingToObj(null);
        }
      }
    }
  }, [startLocations, destinationLocations, pendingFromObj, pendingToObj]);

  // Load stored driver id (if any) and fetch driver details to pre-populate fields
  useEffect(() => {
    (async () => {
      try {
        const token = await AsyncStorage.getItem('accessToken');
        const storedDriverId = normalizeStoredId(await AsyncStorage.getItem('driverId'));
        if (storedDriverId && token) {
          setLoadingDriver(true);
          const res = await fetch(`${DRIVER_BASE_URL}/${storedDriverId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) {
            if (res.status === 404) {
              await AsyncStorage.removeItem('driverId');
              setDriverId(null);
            }
            return;
          }
          const data = await res.json();
          const driver = data.driver || data.data || data;
          if (driver) {
            setDriverId(driver._id || storedDriverId);
            setBusid(driver.busId || '');
            setBusCapacity(driver.busCapacity ? String(driver.busCapacity) : '');
            const fromId = driver.route?.from?.id ?? driver.route?.from?._id ?? driver.route?.from;
            const toId = driver.route?.to?.id ?? driver.route?.to?._id ?? driver.route?.to;

            // If the route contained an embedded object (no id), store it as pending so we can map to ids after locations load
            if (fromId && typeof fromId === 'object') setPendingFromObj(fromId);
            else setSelectedStartLocation(fromId);

            if (toId && typeof toId === 'object') setPendingToObj(toId);
            else setSelectedDestinationLocation(toId);
          }
        }
      } catch (e) {
        console.warn('Failed to load saved driver:', e);
      } finally {
        setLoadingDriver(false);
      }
    })();
  }, []);

  const StepIndicator = ({ step, currentStep }) => {
    const isCompleted = step < currentStep;
    const isActive = step === currentStep;

    return (
      <View style={styles.stepIndicatorContainer}>
        <View
          style={[
            styles.stepCircle,
            isCompleted && styles.stepCircleCompleted,
            isActive && styles.stepCircleActive,
          ]}
        >
          {isCompleted ? (
            <Ionicons name="checkmark" size={18} color="#FFFFFF" />
          ) : (
            <Text
              style={[
                styles.stepNumber,
                isActive && styles.stepNumberActive,
              ]}
            >
              {step}
            </Text>
          )}
        </View>
        {step < 3 && (
          <View
            style={[
              styles.stepLine,
              isCompleted && styles.stepLineCompleted,
            ]}
          />
        )}
      </View>
    );
  };

  const handleBusCapacityChange = (text) => {
    // allow only digits
    const filtered = text.replace(/[^0-9]/g, '');
    setBusCapacity(filtered);
  };

  const validateStep1 = () => {
    const newErrors = {};
    if (!busid || busid.trim() === '') newErrors.busid = 'Bus ID is required';
    if (!busCapacity || busCapacity.toString().trim() === '') {
      newErrors.busCapacity = 'Bus capacity is required';
    } else if (!/^\d+$/.test(busCapacity)) {
      newErrors.busCapacity = 'Bus capacity must be a number';
    } else {
      const cap = parseInt(busCapacity, 10);
      if (cap < 10 || cap > 100) newErrors.busCapacity = 'Bus capacity must be between 10 and 100';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }; 

  const handleNextFromStep1 = () => {
    if (validateStep1()) {
      setErrors({});
      setCurrentStep(2);
    }
  };
 
  const validateStep2 = () => {
  const newErrors = {};
  if (!selectedStartLocation) newErrors.selectedStartLocation = 'Please select starting location';
  if (!selectedDestinationLocation) newErrors.selectedDestinationLocation = 'Please select destination location';
  if (selectedStartLocation && selectedDestinationLocation && selectedStartLocation === selectedDestinationLocation) {
    newErrors.selectedDestinationLocation = 'Starting and destination locations cannot be the same';
  }
  setErrors(newErrors);
  return Object.keys(newErrors).length === 0;
};


  const handleNextFromStep2 = () => {
    if (validateStep2()) {
      setErrors({});
      setCurrentStep(3);
    }
  };

  const handleSubmit = async () => {
    const ok1 = validateStep1();
    const ok2 = validateStep2();
    if (!ok1) {
      setCurrentStep(1);
      return;
    }
    if (!ok2) {
      setCurrentStep(2);
      return;
    }

    setErrors({});
    setSubmitting(true);

    try {
      const token = await AsyncStorage.getItem('accessToken');
      if (!token) {
        setSubmitting(false);
        Alert.alert('Not logged in', 'Please log in to continue', [
          { text: 'OK', onPress: () => navigation.replace('Login') },
        ]);
        return;
      }

      const body = {
        busId: busid,
        busCapacity: parseInt(busCapacity, 10),
        fromId: selectedStartLocation,
        toId: selectedDestinationLocation,
      };

      const isUpdate = !!driverId;
      const url = isUpdate ? `${DRIVER_BASE_URL}/${driverId}` : `${DRIVER_BASE_URL}/bus`;
      const method = isUpdate ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

      // parse response safely (some 500 pages may not be JSON)
      let data = null;
      try {
        data = await res.json();
      } catch (e) {
        try {
          const text = await res.text();
          data = { message: text };
        } catch (e2) {
          data = { message: res.statusText || 'Unknown error' };
        }
      }

      if (res.status === 401) {
        setSubmitting(false);
        Alert.alert('Unauthorized', 'Session expired. Please log in again.', [
          { text: 'OK', onPress: () => navigation.replace('Login') },
        ]);
        return;
      }

      if (!res.ok) {
        setSubmitting(false);
        // Show server-provided message if any
        const msg = (data && data.message) ? (typeof data.message === 'string' ? data.message : JSON.stringify(data.message)) : (isUpdate ? 'Failed to update bus' : 'Failed to create bus');
        Alert.alert('Error', msg);
        return;
      }

      // If we created a new driver, save its id for future PATCH updates
      const savedDriver = data.driver || data;
      if (!isUpdate && savedDriver && (savedDriver._id || savedDriver.id)) {
        const newId = savedDriver._id || savedDriver.id;
        try {
          await AsyncStorage.setItem('driverId', newId);
          setDriverId(newId);
        } catch (e) {
          console.warn('Failed to store driverId:', e);
        }
      }

      // Navigate to dashboard after success
      if (navigation && typeof navigation.replace === 'function') {
        navigation.replace('DriverDashboard');
      } else if (navigation && typeof navigation.navigate === 'function') {
        navigation.navigate('DriverDashboard');
      }
      Alert.alert('Success', isUpdate ? 'Bus updated successfully' : 'Bus created successfully');

    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to save bus');
    } finally {
      setSubmitting(false);
    }
  };

  const renderStep1 = () => ( 
    <View style={styles.stepContent}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionIconContainer}>
          <Ionicons name="bus" size={24} color="#3B82F6" />
        </View>
        <View>
          <Text style={styles.sectionTitle}>Bus Information</Text>
          <Text style={styles.sectionSubtitle}>Enter bus details</Text>
        </View>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>
          Bus ID <Text style={styles.required}>*</Text>
        </Text>
        <TextInput
          style={styles.input}
          value={busid}
          onChangeText={setBusid}
          placeholder="e.g., ABC-1234"
          keyboardType="default"
        />
        {errors.busid && <Text style={styles.errorText}>{errors.busid}</Text>}
        <Text style={styles.helperText}>Enter your assigned bus ID</Text>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>
          Bus Capacity <Text style={styles.required}>*</Text>
        </Text>
        <View style={styles.inputWithIcon}>
          <Ionicons name="people" size={20} color="#9CA3AF" style={styles.inputIcon} />
          <TextInput
            style={styles.inputWithIconText}
            value={busCapacity}
            onChangeText={handleBusCapacityChange}
            placeholder="10"
            keyboardType="numeric"
            maxLength={3}
          />
        </View>
        {errors.busCapacity && <Text style={styles.errorText}>{errors.busCapacity}</Text>}
        <Text style={styles.helperText}>Total passenger capacity (10-100)</Text>
      </View>

      <TouchableOpacity
        style={styles.nextButton}
        onPress={handleNextFromStep1}
      >
        <Text style={styles.nextButtonText}>Next Step</Text>
        <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
      </TouchableOpacity>
    </View>
  );

const renderStep2 = () => (
  <View style={styles.stepContent}>
    <View style={styles.sectionHeader}>
      <View style={[styles.sectionIconContainer, { backgroundColor: '#D1FAE5' }]}>
        <MaterialCommunityIcons name="map-marker-path" size={24} color="#10B981" />
      </View>
      <View>
        <Text style={styles.sectionTitle}>Trip Locations</Text>
        <Text style={styles.sectionSubtitle}>Select start and destination</Text>
      </View>
    </View>

    {loadingDriver ? (
      <View style={{ alignItems: 'center', marginVertical: 12 }}>
        <ActivityIndicator size="small" color="#3B82F6" />
        <Text style={{ marginTop: 8, color: '#6B7280' }}>Loading your saved bus info...</Text>
      </View>
    ) : loadingLocations ? (
      <View style={{ alignItems: 'center', marginVertical: 20 }}>
        <ActivityIndicator size="small" color="#3B82F6" />
        <Text style={{ marginTop: 8, color: '#6B7280' }}>Loading locations...</Text>
      </View>
    ) : locationsError ? (
      <View style={{ marginVertical: 10 }}>
        <Text style={styles.errorText}>{locationsError}</Text>
        <View style={{ flexDirection: 'row', marginTop: 12 }}>
          <TouchableOpacity onPress={fetchLocations} style={[styles.nextButton, { marginRight: 12 }]}>
            <Text style={styles.nextButtonText}>Retry</Text>
          </TouchableOpacity>

          {(typeof locationsError === 'string' &&
            (locationsError.toLowerCase().includes('login') || locationsError.toLowerCase().includes('auth'))) && (
            <TouchableOpacity
              onPress={() => {
                if (navigation && typeof navigation.replace === 'function') navigation.replace('Login');
                else if (navigation && typeof navigation.navigate === 'function') navigation.navigate('Login');
              }}
              style={styles.backButton}
            >
              <Text style={styles.backButtonText}>Login</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    ) : null}

    {/* Starting Location */}
    <View style={styles.formGroup}>
      <Text style={styles.label}>
        Starting Location <Text style={styles.required}>*</Text>
      </Text>
      {startLocations.length === 0 && !loadingLocations && !locationsError && (
        <Text style={styles.helperText}>No starting locations available.</Text>
      )}
      {startLocations.map((location) => (
        <TouchableOpacity
          key={location.id}
          style={[
            styles.locationOption,
            selectedStartLocation === location.id && styles.locationOptionSelected,
          ]}
          onPress={() => setSelectedStartLocation(location.id)}
        >
          <Ionicons
            name="location"
            size={18}
            color={selectedStartLocation === location.id ? '#10B981' : '#9CA3AF'}
          />
          <Text
            style={[
              styles.locationOptionText,
              selectedStartLocation === location.id && styles.locationOptionTextSelected,
            ]}
          >
            {location.name}
          </Text>
        </TouchableOpacity>
      ))}
      {errors.selectedStartLocation && (
        <Text style={styles.errorText}>{errors.selectedStartLocation}</Text>
      )}
    </View>

    {/* Destination Location */}
    <View style={styles.formGroup}>
      <Text style={styles.label}>
        Destination Location <Text style={styles.required}>*</Text>
      </Text>
      {destinationLocations.length === 0 && !loadingLocations && !locationsError && (
        <Text style={styles.helperText}>No destination locations available.</Text>
      )}
      {destinationLocations.map((location) => (
        <TouchableOpacity
          key={location.id}
          style={[
            styles.locationOption,
            selectedDestinationLocation === location.id && styles.locationOptionSelected,
          ]}
          onPress={() => setSelectedDestinationLocation(location.id)}
        >
          <Ionicons
            name="location"
            size={18}
            color={selectedDestinationLocation === location.id ? '#10B981' : '#9CA3AF'}
          />
          <Text
            style={[
              styles.locationOptionText,
              selectedDestinationLocation === location.id && styles.locationOptionTextSelected,
            ]}
          >
            {location.name}
          </Text>
        </TouchableOpacity>
      ))}
      {errors.selectedDestinationLocation && (
        <Text style={styles.errorText}>{errors.selectedDestinationLocation}</Text>
      )}
    </View>

    {/* Buttons */}
    <View style={styles.buttonGroup}>
      <TouchableOpacity
        style={styles.backButton}
        onPress={() => setCurrentStep(1)}
      >
        <Text style={styles.backButtonText}>Back</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.nextButton, { flex: 1, opacity: loadingLocations ? 0.6 : 1 }]}
        onPress={handleNextFromStep2}
        disabled={loadingLocations}
      >
        <Text style={styles.nextButtonText}>Next Step</Text>
        <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
      </TouchableOpacity>
    </View>
  </View>
);
const renderStep3 = () => {
  const selectedStartLocationData = startLocations.find(
    (l) => l.id === selectedStartLocation
  );
  const selectedDestinationLocationData = destinationLocations.find(
    (l) => l.id === selectedDestinationLocation
  );

  return (
    <View style={styles.stepContent}>
      <View style={styles.sectionHeader}>
        <View style={[styles.sectionIconContainer, { backgroundColor: '#D1FAE5' }]}>
          <Ionicons name="checkmark-circle" size={24} color="#10B981" />
        </View>
        <View>
          <Text style={styles.sectionTitle}>Confirm Details</Text>
          <Text style={styles.sectionSubtitle}>Review your information</Text>
        </View>
      </View>

      <View style={styles.confirmCard}>
        <View style={styles.confirmItem}>
          <Text style={styles.confirmLabel}>Bus ID</Text>
          <Text style={styles.confirmValue}>{busid}</Text>
        </View>

        <View style={styles.confirmDivider} />

        <View style={styles.confirmItem}>
          <Text style={styles.confirmLabel}>Bus Capacity</Text>
          <Text style={styles.confirmValue}>{busCapacity} passengers</Text>
        </View>

        <View style={styles.confirmDivider} />

        <View style={styles.confirmItem}>
          <Text style={styles.confirmLabel}>Starting Location</Text>
          <View style={styles.confirmLocationRow}>
            <Ionicons name="location" size={16} color="#10B981" />
            <Text style={styles.confirmLocationText}>
              {selectedStartLocationData?.name}
            </Text>
          </View>
        </View>

        <View style={styles.confirmDivider} />

        <View style={styles.confirmItem}>
          <Text style={styles.confirmLabel}>Destination Location</Text>
          <View style={styles.confirmLocationRow}>
            <Ionicons name="location" size={16} color="#EF4444" />
            <Text style={styles.confirmLocationText}>
              {selectedDestinationLocationData?.name}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.noteCard}>
        <Text style={styles.noteTitle}>Note:</Text>
        <Text style={styles.noteText}>
          Once you start your shift, this information will be visible to passengers tracking your bus in real-time.
        </Text>
      </View>

      <View style={styles.buttonGroup}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => setCurrentStep(2)}
        >
          <Text style={styles.backButtonText}>Back</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleSubmit}
          style={[styles.confirmButton, { flex: 1, opacity: submitting ? 0.7 : 1 }]}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: 8 }} />
          ) : (
            <Ionicons name="checkmark" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
          )}
          <Text style={styles.confirmButtonText}>{submitting ? 'Updating...' : 'Update & Continue'}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <ScrollView showsVerticalScrollIndicator={false}>
 {/* Header */}
      <LinearGradient colors={["#14B8A6", "#0891b2"]} style={styles.header}>
        <View style={styles.headerIcon}>
            <Ionicons name="bus" size={28} color="#3B82F6" />
          </View>
        <View>
          <Text style={styles.headerTitle}>Update Bus Setup</Text>
          <Text style={styles.headerSubtitle}>Update your bus information</Text>
        </View>
      </LinearGradient>

        {/* Step Indicators */}
        <View style={styles.stepsContainer}>
          <StepIndicator step={1} currentStep={currentStep} />
          <StepIndicator step={2} currentStep={currentStep} />
          <StepIndicator step={3} currentStep={currentStep} />
        </View>

        {/* Step Content */}
        {currentStep === 1 && renderStep1()}
        {currentStep === 2 && renderStep2()}
        {currentStep === 3 && renderStep3()}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    backgroundColor: '#0EA5E9',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 40,
  },
  headerIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    color: '#FFFFFF',
    opacity: 0.9,
  },
  stepsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginTop: 20,
    marginBottom: 24,
  },
  stepIndicatorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stepCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#E5E7EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepCircleActive: {
    backgroundColor: '#3B82F6',
  },
  stepCircleCompleted: {
    backgroundColor: '#10B981',
  },
  stepNumber: {
    fontSize: 16,
    fontWeight: '700',
    color: '#9CA3AF',
  },
  stepNumberActive: {
    color: '#FFFFFF',
  },
  stepLine: {
    width: 60,
    height: 3,
    backgroundColor: '#E5E7EB',
    marginHorizontal: 8,
  },
  stepLineCompleted: {
    backgroundColor: '#10B981',
  },
  stepContent: {
    paddingHorizontal: 20,
    paddingBottom: 30,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 24,
  },
  sectionIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1F2937',
  },
  sectionSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 2,
  },
  formGroup: {
    marginBottom: 24,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 8,
  },
  required: {
    color: '#EF4444',
  },
  input: {
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 16,
    fontSize: 16,
    color: '#1F2937',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    placeholderTextColor: '#9CA3AF',
  },
  inputWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  inputIcon: {
    marginRight: 12,
  },
  inputWithIconText: {
    flex: 1,
    paddingVertical: 16,
    fontSize: 16,
    color: '#1F2937',
    placeholderTextColor: '#9CA3AF',
  },
  helperText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 6,
  },
  errorText: {
    color: '#EF4444',
    marginTop: 6,
    fontSize: 13,
    fontWeight: '600',
  },
  radioOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: '#E5E7EB',
  },
  radioOptionSelected: {
    borderColor: '#3B82F6',
    backgroundColor: '#EFF6FF',
  },
  radioOptionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#1F2937',
  },
  radioOptionSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 2,
  },
  radioCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#D1D5DB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  radioCircleSelected: {
    borderColor: '#3B82F6',
  },
  radioCircleInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#3B82F6',
  },
  selectedRouteHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  selectedRouteTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1F2937',
  },
  selectedRouteStops: {
    fontSize: 13,
    color: '#6B7280',
  },
  locationOption: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  locationOptionSelected: {
    borderColor: '#10B981',
    backgroundColor: '#D1FAE5',
    borderWidth: 2,
  },
  locationOptionText: {
    fontSize: 15,
    color: '#1F2937',
    marginLeft: 12,
  },
  locationOptionTextSelected: {
    fontWeight: '600',
    color: '#065F46',
  },
  confirmCard: {
    backgroundColor: '#F0FDFA',
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  confirmItem: {
    marginBottom: 4,
  },
  confirmLabel: {
    fontSize: 13,
    color: '#6B7280',
    marginBottom: 4,
  },
  confirmValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1F2937',
  },
  confirmSubValue: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 2,
  },
  confirmDivider: {
    height: 1,
    backgroundColor: '#D1FAE5',
    marginVertical: 16,
  },
  confirmLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  confirmLocationText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#065F46',
    marginLeft: 6,
  },
  noteCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 24,
    borderLeftWidth: 4,
    borderLeftColor: '#3B82F6',
  },
  noteTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E40AF',
    marginBottom: 6,
  },
  noteText: {
    fontSize: 13,
    color: '#1E40AF',
    lineHeight: 20,
  },
  buttonGroup: {
    flexDirection: 'row',
    gap: 12,
  },
  nextButton: {
    backgroundColor: '#3B82F6',
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  nextButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
  backButton: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButtonText: {
    color: '#374151',
    fontSize: 16,
    fontWeight: '600',
  },
  confirmButton: {
    backgroundColor: '#10B981',
    borderRadius: 12,
    paddingVertical: 16,
    paddingHorizontal: 24,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  confirmButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
});

export default UpdateBusSetup;
