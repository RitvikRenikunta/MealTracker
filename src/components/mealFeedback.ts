import { notificationAsync, NotificationFeedbackType } from 'expo-haptics';
import { Alert } from 'react-native';

export function mealSavedFeedback(withWarning = false) {
  void notificationAsync(withWarning ? NotificationFeedbackType.Warning : NotificationFeedbackType.Success).catch(() => {});
}

export function confirmMealWarning(
  title: string, message: string, label: string, onConfirm: () => void, severity: 'warning' | 'error' = 'warning',
) {
  void notificationAsync(severity === 'error' ? NotificationFeedbackType.Error : NotificationFeedbackType.Warning).catch(() => {});
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: label, onPress: onConfirm },
  ]);
}
