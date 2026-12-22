import React from 'react';
import { Box, SectionMessage, Stack, Text } from '@forge/react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Prevents uncaught UI Kit render exceptions from collapsing the page into a blank white screen.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('[LotLens UI ErrorBoundary]', error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <Box padding="space.200">
          <SectionMessage appearance="error" title="LotLens encountered a display error">
            <Stack space="space.100">
              <Text>{this.state.errorMessage || 'Unexpected rendering error.'}</Text>
              <Text size="small" color="color.text.subtle">
                Refresh the page or check Forge logs if the issue persists.
              </Text>
            </Stack>
          </SectionMessage>
        </Box>
      );
    }
    return this.props.children;
  }
}
