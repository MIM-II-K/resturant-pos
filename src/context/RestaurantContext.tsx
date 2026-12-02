import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleAuthProvider } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { playNewOrderChime } from '../utils/sound';
import { provisionInitialRestaurant } from '../services/seedService';
import type {
  AuditLogEntry,
  ExpenseRecord,
  Ingredient,
  InventoryTransaction,
  MenuCategory,
  MenuItem,
  Order,
  OrderItem,
  PaymentRecord,
  PurchaseRecord,
  QrOrderRequest,
  RecipeLine,
  RestaurantConfig,
  RestaurantTable,
  StaffInvite,
  StaffMember,
  Supplier,
  TableSession,
  UserRole,
} from '../domain/types';

interface MembershipChoice {
  restaurantId: string;
  restaurantName?: string;
  role: UserRole;
  active: boolean;
}

interface RestaurantContextValue {
  user: User | null;
  authReady: boolean;
  memberships: MembershipChoice[];
  activeRestaurantId: string | null;
  setActiveRestaurantId: (id: string) => void;
  role: UserRole | null;
  config: RestaurantConfig | null;
  tables: RestaurantTable[];
  sessions: TableSession[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  orders: Order[];
  qrOrders: QrOrderRequest[];
  ingredients: Ingredient[];
  recipeLinesByMenuItem: Record<string, RecipeLine[]>;
  suppliers: Supplier[];
  purchases: PurchaseRecord[];
  inventoryTransactions: InventoryTransaction[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  members: StaffMember[];
  invites: StaffInvite[];
  auditLogs: AuditLogEntry[];
  loadingWorkspace: boolean;
  syncError: string | null;
  lastSyncedAtMs: number;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  createRestaurant: (params: { name: string; address: string; phone: string }) => Promise<void>;
  refreshSync: () => void;
}

const RestaurantContext = createContext<RestaurantContextValue | null>(null);

function tsToMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export const RestaurantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [memberships, setMemberships] = useState<MembershipChoice[]>([]);
  const [activeRestaurantId, setActiveRestaurantId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('bhatti_active_restaurant');
    } catch {
      return null;
    }
  });
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number>(Date.now());
  const [syncNonce, setSyncNonce] = useState(0);

  const [config, setConfig] = useState<RestaurantConfig | null>(null);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [sessions, setSessions] = useState<TableSession[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [qrOrders, setQrOrders] = useState<QrOrderRequest[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipeLinesByMenuItem, setRecipeLinesByMenuItem] = useState<Record<string, RecipeLine[]>>({});
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [inventoryTransactions, setInventoryTransactions] = useState<InventoryTransaction[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const knownSubmittedIdsRef = useRef<Set<string> | null>(null);
  const knownQrIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setMemberships([]);
        setConfig(null);
      }
    });
    return unsub;
  }, []);

  const discoverMemberships = useCallback(async (currentUser: User) => {
    setLoadingWorkspace(true);
    setSyncError(null);
    try {
      const emailLower = (currentUser.email || '').toLowerCase();
      // 1. Check and auto-accept any PENDING staff invites matching verified email
      if (emailLower) {
        const invSnap = await getDocs(
          query(collectionGroup(db, 'invites'), where('email', '==', emailLower)),
        );
        for (const invDoc of invSnap.docs) {
          const data = invDoc.data();
          if (data.status === 'PENDING') {
            const restRef = invDoc.ref.parent.parent;
            if (restRef) {
              const tokenEmail = currentUser.email || emailLower;
              const batch = writeBatch(db);
              const now = serverTimestamp();
              batch.set(doc(db, 'restaurants', restRef.id, 'members', currentUser.uid), {
                uid: currentUser.uid,
                email: tokenEmail,
                displayName: currentUser.displayName || emailLower.split('@')[0],
                role: data.role,
                active: true,
                createdAt: now,
                updatedAt: now,
              });
              batch.update(invDoc.ref, { status: 'ACCEPTED', updatedAt: now });
              await batch.commit();
            }
          }
        }
      }

      // 2. Discover active memberships via collectionGroup
      const memSnap = await getDocs(
        query(collectionGroup(db, 'members'), where('uid', '==', currentUser.uid)),
      );
      const found: MembershipChoice[] = [];
      memSnap.forEach((d) => {
        const parentRest = d.ref.parent.parent;
        const data = d.data();
        if (parentRest && data.active) {
          found.push({
            restaurantId: parentRest.id,
            role: data.role as UserRole,
            active: true,
          });
        }
      });

      setMemberships(found);
      if (found.length > 0) {
        const stored = activeRestaurantId;
        const valid = found.find((m) => m.restaurantId === stored);
        const chosen = valid ? valid.restaurantId : found[0].restaurantId;
        setActiveRestaurantId(chosen);
        try {
          localStorage.setItem('bhatti_active_restaurant', chosen);
        } catch {
          // ignore
        }
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to load staff memberships');
    } finally {
      setLoadingWorkspace(false);
    }
  }, [activeRestaurantId]);

  useEffect(() => {
    if (authReady && user) {
      void discoverMemberships(user);
    }
  }, [authReady, user, discoverMemberships]);

  const activeMembership = useMemo(
    () => memberships.find((m) => m.restaurantId === activeRestaurantId) || null,
    [memberships, activeRestaurantId],
  );
  const role = activeMembership?.role ?? null;

  // Real-time Firestore listeners for active restaurant
  useEffect(() => {
    if (!user || !activeRestaurantId || !role) return;

    knownSubmittedIdsRef.current = null;
    knownQrIdsRef.current = null;

    const unsubs: (() => void)[] = [];
    const base = `restaurants/${activeRestaurantId}`;

    // 1. Restaurant Config
    unsubs.push(
      onSnapshot(
        doc(db, 'restaurants', activeRestaurantId),
        (snap) => {
          if (snap.exists()) {
            setConfig({ id: snap.id, ...(snap.data() as Omit<RestaurantConfig, 'id'>) });
            setLastSyncedAtMs(Date.now());
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, base),
      ),
    );

    // 2. Tables
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'tables'), orderBy('tableNumber', 'asc')),
        (snap) => {
          setTables(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RestaurantTable, 'id'>) })));
          setLastSyncedAtMs(Date.now());
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/tables`),
      ),
    );

    // 3. Table Sessions
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'tableSessions'), orderBy('openedAt', 'desc')),
        (snap) => {
          setSessions(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                ...(data as Omit<TableSession, 'id' | 'openedAtMs' | 'closedAtMs'>),
                openedAtMs: tsToMs(data.openedAt),
                closedAtMs: data.closedAt ? tsToMs(data.closedAt) : undefined,
              };
            }),
          );
          setLastSyncedAtMs(Date.now());
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/tableSessions`),
      ),
    );

    // 4. Menu Categories
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'menuCategories'), orderBy('sortOrder', 'asc')),
        (snap) => {
          setCategories(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>) })));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/menuCategories`),
      ),
    );

    // 5. Menu Items
    unsubs.push(
      onSnapshot(
        collection(db, base, 'menuItems'),
        (snap) => {
          setMenuItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MenuItem, 'id'>) })));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/menuItems`),
      ),
    );

    // 6. Orders (Real-time Kitchen & Owner sync + Chime alert on new SUBMITTED orders)
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'orders'), orderBy('createdAt', 'desc')),
        (snap) => {
          const list: Order[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...(data as Omit<Order, 'id' | 'createdAtMs' | 'updatedAtMs' | 'readyAtMs'>),
              createdAtMs: tsToMs(data.createdAt),
              updatedAtMs: tsToMs(data.updatedAt),
              readyAtMs: data.readyAt ? tsToMs(data.readyAt) : undefined,
            };
          });
          const submittedSet = new Set(list.filter((o) => o.status === 'SUBMITTED').map((o) => o.id));
          if (knownSubmittedIdsRef.current !== null) {
            for (const id of submittedSet) {
              if (!knownSubmittedIdsRef.current.has(id)) {
                playNewOrderChime();
                break;
              }
            }
          }
          knownSubmittedIdsRef.current = submittedSet;
          setOrders(list);
          setLastSyncedAtMs(Date.now());
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/orders`),
      ),
    );

    // 7. Customer QR Order Requests
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'qrOrders'), orderBy('createdAt', 'desc')),
        (snap) => {
          const list: QrOrderRequest[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...(data as Omit<QrOrderRequest, 'id' | 'createdAtMs'>),
              createdAtMs: tsToMs(data.createdAt),
            };
          });
          const pendingSet = new Set(list.filter((q) => q.status === 'PENDING').map((q) => q.id));
          if (knownQrIdsRef.current !== null) {
            for (const id of pendingSet) {
              if (!knownQrIdsRef.current.has(id)) {
                playNewOrderChime();
                break;
              }
            }
          }
          knownQrIdsRef.current = pendingSet;
          setQrOrders(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/qrOrders`),
      ),
    );

    // 8. Ingredients
    unsubs.push(
      onSnapshot(
        collection(db, base, 'ingredients'),
        (snap) => {
          setIngredients(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Ingredient, 'id'>) })));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/ingredients`),
      ),
    );

    // 9. Inventory Transactions (Kitchen + Owner)
    unsubs.push(
      onSnapshot(
        query(collection(db, base, 'inventoryTransactions'), orderBy('createdAt', 'desc')),
        (snap) => {
          setInventoryTransactions(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                ...(data as Omit<InventoryTransaction, 'id' | 'createdAtMs'>),
                createdAtMs: tsToMs(data.createdAt),
              };
            }),
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/inventoryTransactions`),
      ),
    );

    // 10. Recipes & Lines
    unsubs.push(
      onSnapshot(
        collection(db, base, 'recipes'),
        async (snap) => {
          const map: Record<string, RecipeLine[]> = {};
          await Promise.all(
            snap.docs.map(async (rDoc) => {
              const linesSnap = await getDocs(collection(db, base, 'recipes', rDoc.id, 'lines'));
              map[rDoc.id] = linesSnap.docs.map((l) => ({
                id: l.id,
                ...(l.data() as Omit<RecipeLine, 'id'>),
              }));
            }),
          );
          setRecipeLinesByMenuItem(map);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/recipes`),
      ),
    );

    // 11. OWNER-ONLY Financial, Staff, & Audit Listeners
    if (role === 'OWNER') {
      unsubs.push(
        onSnapshot(
          query(collection(db, base, 'payments'), orderBy('createdAt', 'desc')),
          (snap) => {
            setPayments(
              snap.docs.map((d) => {
                const data = d.data();
                return {
                  id: d.id,
                  ...(data as Omit<PaymentRecord, 'id' | 'createdAtMs'>),
                  createdAtMs: tsToMs(data.createdAt),
                };
              }),
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/payments`),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, base, 'expenses'), orderBy('createdAt', 'desc')),
          (snap) => {
            setExpenses(
              snap.docs.map((d) => {
                const data = d.data();
                return {
                  id: d.id,
                  ...(data as Omit<ExpenseRecord, 'id' | 'createdAtMs'>),
                  createdAtMs: tsToMs(data.createdAt),
                };
              }),
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/expenses`),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, base, 'purchases'), orderBy('createdAt', 'desc')),
          (snap) => {
            setPurchases(
              snap.docs.map((d) => {
                const data = d.data();
                return {
                  id: d.id,
                  ...(data as Omit<PurchaseRecord, 'id' | 'createdAtMs'>),
                  createdAtMs: tsToMs(data.createdAt),
                };
              }),
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/purchases`),
        ),
      );

      unsubs.push(
        onSnapshot(
          collection(db, base, 'suppliers'),
          (snap) => {
            setSuppliers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) })));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/suppliers`),
        ),
      );

      unsubs.push(
        onSnapshot(
          collection(db, base, 'members'),
          (snap) => {
            setMembers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) })));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/members`),
        ),
      );

      unsubs.push(
        onSnapshot(
          collection(db, base, 'invites'),
          (snap) => {
            setInvites(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) })));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/invites`),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, base, 'auditLogs'), orderBy('createdAt', 'desc')),
          (snap) => {
            setAuditLogs(
              snap.docs.map((d) => {
                const data = d.data();
                return {
                  id: d.id,
                  ...(data as Omit<AuditLogEntry, 'id' | 'createdAtMs'>),
                  createdAtMs: tsToMs(data.createdAt),
                };
              }),
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `${base}/auditLogs`),
        ),
      );
    }

    // Reconnection & polling fallback every 25s in case mobile tab slept
    const fallbackTimer = window.setInterval(() => {
      setLastSyncedAtMs(Date.now());
    }, 25000);

    return () => {
      unsubs.forEach((u) => u());
      window.clearInterval(fallbackTimer);
    };
  }, [user, activeRestaurantId, role, syncNonce]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleAuthProvider);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
    setActiveRestaurantId(null);
    try {
      localStorage.removeItem('bhatti_active_restaurant');
    } catch {
      // ignore
    }
  }, []);

  const createRestaurant = useCallback(
    async (params: { name: string; address: string; phone: string }) => {
      if (!user) throw new Error('Must be signed in');
      const restaurantId = `rest_${user.uid.slice(0, 8)}_${Date.now().toString(36)}`;
      await provisionInitialRestaurant({
        restaurantId,
        name: params.name,
        address: params.address,
        phone: params.phone,
        ownerUid: user.uid,
        ownerEmail: user.email || '',
        ownerDisplayName: user.displayName || 'Owner',
      });
      setActiveRestaurantId(restaurantId);
      try {
        localStorage.setItem('bhatti_active_restaurant', restaurantId);
      } catch {
        // ignore
      }
      await discoverMemberships(user);
    },
    [user, discoverMemberships],
  );

  const handleSetActiveRestaurantId = useCallback((id: string) => {
    setActiveRestaurantId(id);
    try {
      localStorage.setItem('bhatti_active_restaurant', id);
    } catch {
      // ignore
    }
  }, []);

  const refreshSync = useCallback(() => {
    setSyncNonce((n) => n + 1);
    if (user) void discoverMemberships(user);
  }, [user, discoverMemberships]);

  return (
    <RestaurantContext.Provider
      value={{
        user,
        authReady,
        memberships,
        activeRestaurantId,
        setActiveRestaurantId: handleSetActiveRestaurantId,
        role,
        config,
        tables,
        sessions,
        categories,
        menuItems,
        orders,
        qrOrders,
        ingredients,
        recipeLinesByMenuItem,
        suppliers,
        purchases,
        inventoryTransactions,
        payments,
        expenses,
        members,
        invites,
        auditLogs,
        loadingWorkspace,
        syncError,
        lastSyncedAtMs,
        signInWithGoogle,
        logout,
        createRestaurant,
        refreshSync,
      }}
    >
      {children}
    </RestaurantContext.Provider>
  );
};

export function useRestaurant(): RestaurantContextValue {
  const ctx = useContext(RestaurantContext);
  if (!ctx) throw new Error('useRestaurant must be used inside RestaurantProvider');
  return ctx;
}

export function useOrderItemsList(restaurantId: string | null, orderId: string | null): OrderItem[] {
  const [items, setItems] = useState<OrderItem[]>([]);

  useEffect(() => {
    if (!restaurantId || !orderId) {
      setItems([]);
      return;
    }
    const path = `restaurants/${restaurantId}/orders/${orderId}/items`;
    const unsub = onSnapshot(
      collection(db, path),
      (snap) => {
        setItems(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...(data as Omit<OrderItem, 'id' | 'createdAtMs'>),
              createdAtMs: tsToMs(data.createdAt),
            };
          }),
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );
    return unsub;
  }, [restaurantId, orderId]);

  return items;
}

export function useSessionOrderItems(restaurantId: string | null, orderIds: string[]): OrderItem[] {
  const [itemsByOrder, setItemsByOrder] = useState<Record<string, OrderItem[]>>({});
  const orderIdsKey = orderIds.join('|');

  useEffect(() => {
    if (!restaurantId || orderIds.length === 0) {
      setItemsByOrder({});
      return;
    }

    const activeIds = new Set(orderIds);
    setItemsByOrder((prev) => {
      const next: Record<string, OrderItem[]> = {};
      for (const id of Object.keys(prev)) {
        if (activeIds.has(id)) next[id] = prev[id];
      }
      return next;
    });

    const unsubs = orderIds.map((orderId) => {
      const path = `restaurants/${restaurantId}/orders/${orderId}/items`;
      return onSnapshot(
        collection(db, path),
        (snap) => {
          const list = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...(data as Omit<OrderItem, 'id' | 'createdAtMs'>),
              createdAtMs: tsToMs(data.createdAt),
            };
          });
          setItemsByOrder((prev) => ({ ...prev, [orderId]: list }));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, path),
      );
    });

    return () => {
      unsubs.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, orderIdsKey]);

  return useMemo(
    () => orderIds.flatMap((id) => itemsByOrder[id] || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderIdsKey, itemsByOrder],
  );
}
