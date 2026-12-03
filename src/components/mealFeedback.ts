import { notificationAsync, NotificationFeedbackType } from 'expo-haptics';
import { Alert } from 'react-native';

export function mealSavedFeedback() {
  void notificationAsync(NotificationFeedbackType.Success).catch(() => {});
}

export function confirmMealWarning(title: string, message: string, label: string, onConfirm: () => void) {
  void notificationAsync(NotificationFeedbackType.Warning).catch(() => {});
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: label, onPress: onConfirm },
  ]);
}
