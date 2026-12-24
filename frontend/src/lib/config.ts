export interface AppConfig {
  awsRegion: string;
  apiEndpoint: string;
  cognitoUserPoolId: string;
  cognitoClientId: string;
  localAuth: boolean;
}

export function getAppConfig(): AppConfig {
  return {
    awsRegion: (import.meta.env.VITE_AWS_REGION as string | undefined) ?? 'us-east-1',
    apiEndpoint: ((import.meta.env.VITE_API_ENDPOINT as string | undefined) ?? '').replace(/\/+$/, ''),
    cognitoUserPoolId: (import.meta.env.VITE_COGNITO_USER_POOL_ID as string | undefined) ?? '',
    cognitoClientId: (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined) ?? '',
    localAuth: Boolean(import.meta.env.DEV) && import.meta.env.VITE_LOCAL_AUTH === 'true',
  };
}
