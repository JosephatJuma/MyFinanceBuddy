declare module "react-native-get-sms-android" {
  interface SmsAndroidModule {
    list(
      filter: string,
      onError: (error: string) => void,
      onSuccess: (count: number, messages: string) => void
    ): void;
  }

  const SmsAndroid: SmsAndroidModule;
  export default SmsAndroid;
}
