import {
  onSnapshot,
  Query,
  DocumentReference,
  QuerySnapshot,
  DocumentSnapshot,
  FirestoreError,
  Unsubscribe,
} from 'firebase/firestore';
import { auth } from '../config/firebase';

/**
 * Wrapper seguro para suscripciones en tiempo real de Firestore (`onSnapshot`).
 * - Nunca se suscribe si `!auth.currentUser` (retorna un unsubscribe vacío `() => {}`).
 * - Incluye siempre el callback de error `(error) => console.warn(\`[Firestore \${contextName}]\`, error.code)`
 *   para que ningún error de red o permisos dispare un `Uncaught Error in snapshot listener` que rompa la pantalla.
 */
export function safeOnSnapshot<T = any>(
  target: Query<T> | DocumentReference<T>,
  onNext: (snapshot: any) => void,
  contextName: string = 'Listener',
  onErrorCallback?: (error: FirestoreError) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }

  try {
    return onSnapshot(
      target as any,
      (snapshot: QuerySnapshot<T> | DocumentSnapshot<T>) => {
        try {
          onNext(snapshot);
        } catch (handlerError) {
          console.warn(`[Firestore ${contextName}:onNext]`, handlerError);
        }
      },
      (error: FirestoreError) => {
        console.error(`[Firestore ${contextName}]`, error?.code || error?.message || error);
        if (onErrorCallback) {
          try {
            onErrorCallback(error);
          } catch {}
        }
      }
    );
  } catch (setupError: any) {
    console.error(`[Firestore ${contextName}:setup]`, setupError?.code || setupError);
    if (onErrorCallback) {
      try {
        onErrorCallback(setupError);
      } catch {}
    }
    return () => {};
  }
}
