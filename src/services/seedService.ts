import { doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreError';
import { getNepaliDateKey } from '../domain/time';
import { generateNonGuessableQrToken } from '../utils/qr';

export function generateQrToken(): string {
  return generateNonGuessableQrToken(24);
}

export async function provisionInitialRestaurant(params: {
  restaurantId: string;
  name: string;
  address: string;
  phone: string;
  ownerUid: string;
  ownerEmail: string;
  ownerDisplayName: string;
}): Promise<void> {
  const { restaurantId, name, address, phone, ownerUid, ownerEmail, ownerDisplayName } = params;
  const now = serverTimestamp();
  const nepaliDate = getNepaliDateKey();

  // 1. Commit Restaurant Root first so Firestore security rules' exists()/get()
  //    checks for subcollections evaluate against the persisted parent document.
  const restRef = doc(db, 'restaurants', restaurantId);
  try {
    await setDoc(restRef, {
      name,
      address,
      phone,
      ownerUid,
      ownerEmail,
      timezone: 'Asia/Kathmandu',
      currency: 'NPR',
      vatRateBps: 1300,
      serviceChargeBps: 1000,
      pricesIncludeVat: false,
      roundCashToRupee: false,
      allowNegativeStockOverride: false,
      qrOrderingEnabled: true,
      tableCount: 5,
      orderSeq: 0,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `restaurants/${restaurantId}`);
  }

  // 2. Commit Owner Member Doc so owner membership is active immediately.
  const memberRef = doc(db, 'restaurants', restaurantId, 'members', ownerUid);
  try {
    await setDoc(memberRef, {
      uid: ownerUid,
      email: ownerEmail,
      displayName: ownerDisplayName || 'Owner',
      role: 'OWNER',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `restaurants/${restaurantId}/members/${ownerUid}`);
  }

  const batch = writeBatch(db);

  // 3. Initial 5 Dining Tables + Non-Guessable QR Token Lookups
  for (let i = 1; i <= 5; i++) {
    const tableId = `table_${i}`;
    const label = `Table ${i}`;
    const qrToken = generateQrToken();
    batch.set(doc(db, 'restaurants', restaurantId, 'tables', tableId), {
      tableNumber: i,
      label,
      capacity: i === 5 ? 6 : 4,
      status: 'AVAILABLE',
      activeSessionId: '',
      qrToken,
      updatedAt: now,
    });
    batch.set(doc(db, 'restaurants', restaurantId, 'qrTokens', qrToken), {
      restaurantName: name,
      tableId,
      tableLabel: label,
      qrOrderingEnabled: true,
      updatedAt: now,
    });
  }

  // 4. Menu Categories
  const categories = [
    { id: 'cat_momos', name: 'Momos & Dumplings', sortOrder: 1 },
    { id: 'cat_thali', name: 'Thali & Rice', sortOrder: 2 },
    { id: 'cat_noodles', name: 'Noodles & Snacks', sortOrder: 3 },
    { id: 'cat_drinks', name: 'Beverages & Chiya', sortOrder: 4 },
  ];
  for (const cat of categories) {
    batch.set(doc(db, 'restaurants', restaurantId, 'menuCategories', cat.id), {
      name: cat.name,
      sortOrder: cat.sortOrder,
      active: true,
      isPublic: true,
      updatedAt: now,
    });
  }

  // 5. Authentic Nepali Menu Items (using local generated assets)
  const menuItems = [
    {
      id: 'item_chicken_momo',
      categoryId: 'cat_momos',
      name: 'Chicken Steam Momo (10 pcs)',
      description: 'Hand-pleated minced chicken momos steamed fresh, served with roasted tomato-sesame achar.',
      imageUrl: '/src/assets/images/dish_chicken_momo_1795751124060.jpg',
      pricePaisa: 22000,
      prepMinutes: 14,
      prepNotes: 'Serve hot with sesame-tomato achar.',
      modifiers: [
        { id: 'mod_jhol', name: 'Add Jhol Soup', pricePaisa: 3000 },
        { id: 'mod_fry', name: 'Kothey Pan-Fried', pricePaisa: 2500 },
      ],
    },
    {
      id: 'item_veg_momo',
      categoryId: 'cat_momos',
      name: 'Veg Steam Momo (10 pcs)',
      description: 'Cabbage, paneer, onion, ginger, and mountain spices steamed in thin dough.',
      imageUrl: '/src/assets/images/dish_chicken_momo_1795751124060.jpg',
      pricePaisa: 16000,
      prepMinutes: 12,
      prepNotes: 'Vegetarian batch.',
      modifiers: [{ id: 'mod_jhol', name: 'Add Jhol Soup', pricePaisa: 3000 }],
    },
    {
      id: 'item_dal_bhat_chicken',
      categoryId: 'cat_thali',
      name: 'Nepali Chicken Dal Bhat Thali',
      description: 'Steamed basmati rice, black lentil dal, local chicken curry, seasonal tarkari, saag, and achar.',
      imageUrl: '/src/assets/images/dish_dal_bhat_1795751124787.jpg',
      pricePaisa: 38000,
      prepMinutes: 16,
      prepNotes: 'Confirm spice preference; serve brass thali hot.',
      modifiers: [{ id: 'mod_ghee', name: 'Extra Mountain Ghee', pricePaisa: 4000 }],
    },
    {
      id: 'item_dal_bhat_veg',
      categoryId: 'cat_thali',
      name: 'Traditional Veg Dal Bhat Thali',
      description: 'Steamed basmati rice, slow-simmered black dal, aloo-cauliflower tarkari, rayo saag, and papad.',
      imageUrl: '/src/assets/images/dish_dal_bhat_1795751124787.jpg',
      pricePaisa: 28000,
      prepMinutes: 12,
      prepNotes: 'Pure vegetarian thali.',
      modifiers: [{ id: 'mod_ghee', name: 'Extra Mountain Ghee', pricePaisa: 4000 }],
    },
    {
      id: 'item_chicken_chowmein',
      categoryId: 'cat_noodles',
      name: 'Chicken Chowmein',
      description: 'Wok-tossed Nepali street-style noodles with seared chicken, cabbage, carrots, and spring onion.',
      imageUrl: '/src/assets/images/dish_chowmein_1795751124595.jpg',
      pricePaisa: 24000,
      prepMinutes: 11,
      prepNotes: 'High flame wok toss.',
      modifiers: [{ id: 'mod_egg', name: 'Add Fried Egg', pricePaisa: 3500 }],
    },
    {
      id: 'item_veg_chowmein',
      categoryId: 'cat_noodles',
      name: 'Veg Chowmein',
      description: 'Crisp stir-fried noodles with garden vegetables and soy-timur seasoning.',
      imageUrl: '/src/assets/images/dish_chowmein_1795751124595.jpg',
      pricePaisa: 18000,
      prepMinutes: 10,
      prepNotes: 'Vegetarian wok.',
      modifiers: [],
    },
    {
      id: 'item_masala_chiya',
      categoryId: 'cat_drinks',
      name: 'Masala Milk Chiya',
      description: 'Ilam black tea simmered with whole milk, crushed cardamom, cinnamon, and ginger.',
      imageUrl: '/src/assets/images/dish_masala_chiya_1795751126148.jpg',
      pricePaisa: 6000,
      prepMinutes: 5,
      prepNotes: 'Serve piping hot.',
      modifiers: [{ id: 'mod_less_sugar', name: 'Less Sugar', pricePaisa: 0 }],
    },
    {
      id: 'item_lemon_tea',
      categoryId: 'cat_drinks',
      name: 'Hot Lemon Honey Tea',
      description: 'Fresh squeezed kagati lemon with mountain honey and warm water.',
      imageUrl: '/src/assets/images/dish_masala_chiya_1795751126148.jpg',
      pricePaisa: 7000,
      prepMinutes: 4,
      prepNotes: 'Fresh kagati squeeze.',
      modifiers: [],
    },
  ];

  for (const item of menuItems) {
    batch.set(doc(db, 'restaurants', restaurantId, 'menuItems', item.id), {
      categoryId: item.categoryId,
      name: item.name,
      description: item.description,
      imageUrl: item.imageUrl,
      pricePaisa: item.pricePaisa,
      available: true,
      isPublic: true,
      prepNotes: item.prepNotes,
      prepMinutes: item.prepMinutes,
      modifiers: item.modifiers,
      updatedAt: now,
    });
  }

  // 6. Opening Ingredients + Ledger Transactions
  const ingredients = [
    { id: 'ing_chicken', name: 'Chicken Mince / Curry Cut', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 8000, minThresholdBaseQty: 2000, avgCostPerBaseUnitPaisa: 46 },
    { id: 'ing_flour', name: 'Maida Flour', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 10000, minThresholdBaseQty: 2500, avgCostPerBaseUnitPaisa: 9 },
    { id: 'ing_onion', name: 'Red Onion', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 6000, minThresholdBaseQty: 1500, avgCostPerBaseUnitPaisa: 11 },
    { id: 'ing_spices', name: 'Momo & Curry Masala', displayUnit: 'g', baseUnit: 'g', currentBaseQty: 1500, minThresholdBaseQty: 300, avgCostPerBaseUnitPaisa: 90 },
    { id: 'ing_rice', name: 'Basmati Rice', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 20000, minThresholdBaseQty: 5000, avgCostPerBaseUnitPaisa: 16 },
    { id: 'ing_lentils', name: 'Black Lentils (Kalo Dal)', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 6000, minThresholdBaseQty: 1500, avgCostPerBaseUnitPaisa: 22 },
    { id: 'ing_noodles', name: 'Chowmein Noodles', displayUnit: 'kg', baseUnit: 'g', currentBaseQty: 8000, minThresholdBaseQty: 2000, avgCostPerBaseUnitPaisa: 18 },
    { id: 'ing_milk', name: 'Fresh Whole Milk', displayUnit: 'l', baseUnit: 'ml', currentBaseQty: 6000, minThresholdBaseQty: 1500, avgCostPerBaseUnitPaisa: 12 },
    { id: 'ing_tea', name: 'Ilam CTC Tea Leaves', displayUnit: 'g', baseUnit: 'g', currentBaseQty: 1000, minThresholdBaseQty: 200, avgCostPerBaseUnitPaisa: 85 },
  ];

  for (const ing of ingredients) {
    batch.set(doc(db, 'restaurants', restaurantId, 'ingredients', ing.id), {
      name: ing.name,
      displayUnit: ing.displayUnit,
      baseUnit: ing.baseUnit,
      currentBaseQty: ing.currentBaseQty,
      reservedBaseQty: 0,
      minThresholdBaseQty: ing.minThresholdBaseQty,
      avgCostPerBaseUnitPaisa: ing.avgCostPerBaseUnitPaisa,
      updatedAt: now,
    });
    batch.set(doc(db, 'restaurants', restaurantId, 'inventoryTransactions', `open_${ing.id}`), {
      ingredientId: ing.id,
      ingredientName: ing.name,
      type: 'OPENING',
      deltaBaseQty: ing.currentBaseQty,
      referenceId: 'opening_seed',
      reason: 'Opening stock balance',
      nepaliDate,
      actorUid: ownerUid,
      createdAt: now,
    });
  }

  // 7. Recipes (including Chicken Momo exact specification: 150g Chicken, 100g Flour, 20g Onion, 10g Spices)
  const recipes: {
    menuItemId: string;
    menuItemName: string;
    lines: { id: string; ingredientId: string; ingredientName: string; baseUnit: 'g' | 'ml' | 'pcs'; baseQtyPerServing: number }[];
  }[] = [
    {
      menuItemId: 'item_chicken_momo',
      menuItemName: 'Chicken Steam Momo (10 pcs)',
      lines: [
        { id: 'l1', ingredientId: 'ing_chicken', ingredientName: 'Chicken Mince / Curry Cut', baseUnit: 'g', baseQtyPerServing: 150 },
        { id: 'l2', ingredientId: 'ing_flour', ingredientName: 'Maida Flour', baseUnit: 'g', baseQtyPerServing: 100 },
        { id: 'l3', ingredientId: 'ing_onion', ingredientName: 'Red Onion', baseUnit: 'g', baseQtyPerServing: 20 },
        { id: 'l4', ingredientId: 'ing_spices', ingredientName: 'Momo & Curry Masala', baseUnit: 'g', baseQtyPerServing: 10 },
      ],
    },
    {
      menuItemId: 'item_veg_momo',
      menuItemName: 'Veg Steam Momo (10 pcs)',
      lines: [
        { id: 'l1', ingredientId: 'ing_flour', ingredientName: 'Maida Flour', baseUnit: 'g', baseQtyPerServing: 100 },
        { id: 'l2', ingredientId: 'ing_onion', ingredientName: 'Red Onion', baseUnit: 'g', baseQtyPerServing: 40 },
        { id: 'l3', ingredientId: 'ing_spices', ingredientName: 'Momo & Curry Masala', baseUnit: 'g', baseQtyPerServing: 10 },
      ],
    },
    {
      menuItemId: 'item_dal_bhat_chicken',
      menuItemName: 'Nepali Chicken Dal Bhat Thali',
      lines: [
        { id: 'l1', ingredientId: 'ing_rice', ingredientName: 'Basmati Rice', baseUnit: 'g', baseQtyPerServing: 220 },
        { id: 'l2', ingredientId: 'ing_lentils', ingredientName: 'Black Lentils (Kalo Dal)', baseUnit: 'g', baseQtyPerServing: 70 },
        { id: 'l3', ingredientId: 'ing_chicken', ingredientName: 'Chicken Mince / Curry Cut', baseUnit: 'g', baseQtyPerServing: 180 },
        { id: 'l4', ingredientId: 'ing_spices', ingredientName: 'Momo & Curry Masala', baseUnit: 'g', baseQtyPerServing: 12 },
      ],
    },
    {
      menuItemId: 'item_dal_bhat_veg',
      menuItemName: 'Traditional Veg Dal Bhat Thali',
      lines: [
        { id: 'l1', ingredientId: 'ing_rice', ingredientName: 'Basmati Rice', baseUnit: 'g', baseQtyPerServing: 220 },
        { id: 'l2', ingredientId: 'ing_lentils', ingredientName: 'Black Lentils (Kalo Dal)', baseUnit: 'g', baseQtyPerServing: 80 },
        { id: 'l3', ingredientId: 'ing_spices', ingredientName: 'Momo & Curry Masala', baseUnit: 'g', baseQtyPerServing: 10 },
      ],
    },
    {
      menuItemId: 'item_chicken_chowmein',
      menuItemName: 'Chicken Chowmein',
      lines: [
        { id: 'l1', ingredientId: 'ing_noodles', ingredientName: 'Chowmein Noodles', baseUnit: 'g', baseQtyPerServing: 180 },
        { id: 'l2', ingredientId: 'ing_chicken', ingredientName: 'Chicken Mince / Curry Cut', baseUnit: 'g', baseQtyPerServing: 100 },
        { id: 'l3', ingredientId: 'ing_onion', ingredientName: 'Red Onion', baseUnit: 'g', baseQtyPerServing: 30 },
      ],
    },
    {
      menuItemId: 'item_veg_chowmein',
      menuItemName: 'Veg Chowmein',
      lines: [
        { id: 'l1', ingredientId: 'ing_noodles', ingredientName: 'Chowmein Noodles', baseUnit: 'g', baseQtyPerServing: 180 },
        { id: 'l2', ingredientId: 'ing_onion', ingredientName: 'Red Onion', baseUnit: 'g', baseQtyPerServing: 35 },
      ],
    },
    {
      menuItemId: 'item_masala_chiya',
      menuItemName: 'Masala Milk Chiya',
      lines: [
        { id: 'l1', ingredientId: 'ing_milk', ingredientName: 'Fresh Whole Milk', baseUnit: 'ml', baseQtyPerServing: 140 },
        { id: 'l2', ingredientId: 'ing_tea', ingredientName: 'Ilam CTC Tea Leaves', baseUnit: 'g', baseQtyPerServing: 5 },
      ],
    },
  ];

  for (const r of recipes) {
    batch.set(doc(db, 'restaurants', restaurantId, 'recipes', r.menuItemId), {
      menuItemId: r.menuItemId,
      menuItemName: r.menuItemName,
      updatedAt: now,
    });
    for (const line of r.lines) {
      batch.set(doc(db, 'restaurants', restaurantId, 'recipes', r.menuItemId, 'lines', line.id), {
        ingredientId: line.ingredientId,
        ingredientName: line.ingredientName,
        baseUnit: line.baseUnit,
        baseQtyPerServing: line.baseQtyPerServing,
        updatedAt: now,
      });
    }
  }

  // 8. Suppliers
  batch.set(doc(db, 'restaurants', restaurantId, 'suppliers', 'sup_kalimati'), {
    name: 'Kalimati Fresh Agro',
    phone: '+977-9841001122',
    notes: 'Daily vegetables, onions & fresh herbs',
    updatedAt: now,
  });
  batch.set(doc(db, 'restaurants', restaurantId, 'suppliers', 'sup_valley_poultry'), {
    name: 'Valley Fresh Poultry & Dairy',
    phone: '+977-9803004455',
    notes: 'Morning chicken & whole milk delivery',
    updatedAt: now,
  });

  // 9. Audit Log
  batch.set(doc(db, 'restaurants', restaurantId, 'auditLogs', `init_${Date.now()}`), {
    actorUid: ownerUid,
    actorEmail: ownerEmail,
    actorRole: 'OWNER',
    action: 'RESTAURANT_INITIALIZED',
    entityType: 'restaurant',
    entityId: restaurantId,
    details: `Initialized ${name} with 5 tables, Nepali menu, recipes, and opening stock.`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `restaurants/${restaurantId}`);
  }

  // 10. Upsert Top-Level User Profile & Private PII after member doc is persisted
  const userRef = doc(db, 'users', ownerUid);
  const userNow = serverTimestamp();
  try {
    const existingUserSnap = await getDoc(userRef);
    if (!existingUserSnap.exists()) {
      await setDoc(userRef, {
        uid: ownerUid,
        displayName: ownerDisplayName || 'Owner',
        roleId: 'OWNER',
        active: true,
        authProvider: 'GOOGLE',
        defaultRestaurantId: restaurantId,
        createdAt: userNow,
        updatedAt: userNow,
      });
    } else {
      await updateDoc(userRef, {
        displayName: ownerDisplayName || 'Owner',
        defaultRestaurantId: restaurantId,
        updatedAt: userNow,
      });
    }

    await setDoc(doc(db, 'users', ownerUid, 'private', 'info'), {
      email: ownerEmail,
      phone: phone.slice(0, 30),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${ownerUid}`);
  }
}
