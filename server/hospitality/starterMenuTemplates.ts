import { asc, eq } from 'drizzle-orm';
import { categories, globalMenuItems, menuItems } from '@shared/schema';
import type { CategoryMenuGroupSetting, StarterMenuTemplateId } from '@shared/venueConfig';

interface StarterDishSpec {
  name: string;
  nameAr: string;
  description: string;
  descriptionAr: string;
  price: string;
  unit: string;
  prepTimeMins: number;
  tags: string[];
  allergenTags: string[];
}

interface StarterCategorySpec {
  title: string;
  titleAr: string;
  menuGroup: CategoryMenuGroupSetting;
  items: StarterDishSpec[];
}

export const STARTER_CONCEPT_MENUS: Record<
  Exclude<StarterMenuTemplateId, 'library_sample' | 'empty'>,
  StarterCategorySpec[]
> = {
  specialty_cafe: [
    {
      title: 'Signature Espresso & Cold Brew',
      titleAr: 'الإسبريسو والقهوة الباردة',
      menuGroup: 'drinks',
      items: [
        {
          name: 'Spanish Saffron Latte',
          nameAr: 'سبانش لاتيه بالزعفران',
          description: 'Double-shot single-origin espresso over velvety saffron milk, served hot or iced.',
          descriptionAr: 'دبل شوت إسبريسو مع حليب مخملي منكّه بالزعفران الفاخر، يقدم ساخناً أو مثلجاً.',
          price: '26.00',
          unit: 'cup',
          prepTimeMins: 4,
          tags: ['Bestseller'],
          allergenTags: ['Dairy'],
        },
        {
          name: 'Ethiopian V60 Pour-Over',
          nameAr: 'قهوة مقطرة إثيوبية V60',
          description: 'Hand-poured washed heirloom beans with jasmine, bergamot, and peach notes.',
          descriptionAr: 'تقطير يدوي لحبوب إثيوبية مغسولة بنكهات الياسمين والبرغموت والخوخ.',
          price: '28.00',
          unit: 'carafe',
          prepTimeMins: 5,
          tags: ['Vegan'],
          allergenTags: [],
        },
        {
          name: 'Pistachio Cortado',
          nameAr: 'كورتادو الفستق',
          description: 'Rich ristretto balanced with house-roasted Sicilian pistachio cream.',
          descriptionAr: 'ريستريتو غني متوازن مع كريمة الفستق الصقلي المحمص.',
          price: '24.00',
          unit: 'cup',
          prepTimeMins: 4,
          tags: ['New'],
          allergenTags: ['Dairy', 'Nuts'],
        },
      ],
    },
    {
      title: 'Artisanal Viennoiserie & Toast',
      titleAr: 'المخبوزات والتوست الحرفي',
      menuGroup: 'food',
      items: [
        {
          name: 'Zaatar & Labneh Croissant',
          nameAr: 'كرواسون الزعتر واللبنة',
          description: 'Flaky French-butter pastry filled with whipped strained labneh, wild thyme, and olive oil.',
          descriptionAr: 'عجينة مورقة بالزبدة الفرنسية محشوة باللبنة الكريمية والزعتر البري وزيت الزيتون.',
          price: '29.00',
          unit: 'piece',
          prepTimeMins: 6,
          tags: ['Bestseller', 'Vegetarian'],
          allergenTags: ['Gluten', 'Dairy', 'Sesame'],
        },
        {
          name: 'Truffle Scrambled Brioche',
          nameAr: 'بريوش البيض بالكمأة',
          description: 'Soft-folded organic eggs, aged cheddar, and black truffle glaze on toasted brioche.',
          descriptionAr: 'بيض عضوي مخفوق مع شيدر معتق ولمسة كمأة سوداء على خبز البريوش المحمص.',
          price: '44.00',
          unit: 'plate',
          prepTimeMins: 9,
          tags: ['Vegetarian'],
          allergenTags: ['Gluten', 'Dairy', 'Eggs'],
        },
        {
          name: 'Burnt Basque Cheesecake',
          nameAr: 'تشيزكيك سان سيباستيان',
          description: 'Caramelized crust with a creamy Madagascar vanilla center and warm dark chocolate pour.',
          descriptionAr: 'تشيزكيك مخبوز بقشرة مكرملة وقلب فانيليا كريمي مع صوص الشوكولاتة الداكنة الدافئ.',
          price: '36.00',
          unit: 'slice',
          prepTimeMins: 4,
          tags: ['Bestseller'],
          allergenTags: ['Dairy', 'Eggs', 'Gluten'],
        },
      ],
    },
  ],

  casual_dining: [
    {
      title: 'Wood-Fired Starters & Salads',
      titleAr: 'المقبلات والسلطات',
      menuGroup: 'snacks',
      items: [
        {
          name: 'Charred Halloumi & Pomegranate',
          nameAr: 'حلوم مشوي بالرمان',
          description: 'Flame-seared Cypriot halloumi, pomegranate molasses glaze, mint, and toasted pine nuts.',
          descriptionAr: 'جبنة حلوم مشوية على اللهب مع دبس الرمان والنعناع والصنوبر المحمص.',
          price: '42.00',
          unit: 'plate',
          prepTimeMins: 8,
          tags: ['Vegetarian'],
          allergenTags: ['Dairy', 'Nuts'],
        },
        {
          name: 'Crispy Dynamite Shrimp',
          nameAr: 'روبيان داينمايت مقرمش',
          description: 'Tempura gulf prawns tossed in smoky chili-lime emulsion over shredded baby gem.',
          descriptionAr: 'روبيان الخليج مقرمش بصلصة الفلفل المدخن والليمون فوق خس طازج.',
          price: '54.00',
          unit: 'plate',
          prepTimeMins: 10,
          tags: ['Bestseller', 'Spicy'],
          allergenTags: ['Shellfish', 'Gluten', 'Eggs'],
        },
      ],
    },
    {
      title: 'Mains & Charcoal Grill',
      titleAr: 'الأطباق الرئيسية والمشاوي',
      menuGroup: 'food',
      items: [
        {
          name: 'Wagyu Smash Burger',
          nameAr: 'برغر واغيو سماش',
          description: 'Double seared MB7 wagyu patties, aged American cheese, caramelized onion, and house sauce.',
          descriptionAr: 'شريحتان من لحم الواغيو المشوي مع الجبن المعتق والبصل المكرمل والصوص الخاص.',
          price: '68.00',
          unit: 'serving',
          prepTimeMins: 12,
          tags: ['Bestseller'],
          allergenTags: ['Gluten', 'Dairy', 'Eggs'],
        },
        {
          name: 'Saffron Lemon Half Chicken',
          nameAr: 'نصف دجاجة بالزعفران والليمون',
          description: 'Charcoal-roasted baby chicken marinated in saffron, preserved lemon, and sumac.',
          descriptionAr: 'نصف دجاجة مشوية على الفحم متبلة بالزعفران والليمون المعتق والسماق.',
          price: '76.00',
          unit: 'plate',
          prepTimeMins: 16,
          tags: ['Gluten-Free'],
          allergenTags: [],
        },
      ],
    },
    {
      title: 'Craft Refreshers',
      titleAr: 'المشروبات المنعشة',
      menuGroup: 'drinks',
      items: [
        {
          name: 'Passionfruit Mint Cooler',
          nameAr: 'موهيتو الباشن فروت والنعناع',
          description: 'Fresh passionfruit pulp, crushed garden mint, lime, and sparkling water.',
          descriptionAr: 'لب الباشن فروت الطازج مع النعناع والليمون والمياه الفوارة.',
          price: '26.00',
          unit: 'glass',
          prepTimeMins: 4,
          tags: ['Vegan'],
          allergenTags: [],
        },
        {
          name: 'Salted Date Milkshake',
          nameAr: 'ميلك شيك التمر المملح',
          description: 'Medjool dates blended with vanilla bean gelato and sea salt caramel.',
          descriptionAr: 'تمر المجهول ممزوج مع آيس كريم الفانيليا والكراميل المملح.',
          price: '32.00',
          unit: 'glass',
          prepTimeMins: 5,
          tags: ['New'],
          allergenTags: ['Dairy'],
        },
      ],
    },
  ],

  artisan_dessert: [
    {
      title: 'Dipped Berries & Chocolate Cups',
      titleAr: 'الفراولة المغمسة وأكواب الشوكولاتة',
      menuGroup: 'sweets',
      items: [
        {
          name: 'Belgian Milk Chocolate Strawberry Cup',
          nameAr: 'كوب الفراولة بالشوكولاتة البلجيكية',
          description: 'Chilled Japanese-style sweet strawberries drenched in warm Belgian milk chocolate.',
          descriptionAr: 'فراولة طازجة باردة مغمورة بالشوكولاتة البلجيكية الدافئة.',
          price: '38.00',
          unit: 'cup',
          prepTimeMins: 5,
          tags: ['Bestseller'],
          allergenTags: ['Dairy', 'Soy'],
        },
        {
          name: 'Kunafa Pistachio Berry Box',
          nameAr: 'بوكس الفراولة بالكنافة والفستق',
          description: 'Fresh berries layered with toasted kataifi crunch, pistachio praline, and dark chocolate.',
          descriptionAr: 'فراولة طازجة بطبقات الكنافة المحمصة وكريمة الفستق والشوكولاتة الداكنة.',
          price: '48.00',
          unit: 'box',
          prepTimeMins: 6,
          tags: ['Bestseller', 'New'],
          allergenTags: ['Dairy', 'Gluten', 'Nuts'],
        },
      ],
    },
    {
      title: 'Gelato, Crepes & Cold Drinks',
      titleAr: 'الجيلاتو والكريب والمشروبات',
      menuGroup: 'drinks',
      items: [
        {
          name: 'Fudge Brownie Crepe Fold',
          nameAr: 'كريب البراوني والشوكولاتة',
          description: 'Thin French crepe folded with warm fudge brownie cubes and hazelnut drizzle.',
          descriptionAr: 'كريب فرنسي رقيق محشو بمكعبات البراوني الدافئة وصوص البندق.',
          price: '42.00',
          unit: 'plate',
          prepTimeMins: 7,
          tags: ['Vegetarian'],
          allergenTags: ['Gluten', 'Dairy', 'Eggs', 'Nuts'],
        },
        {
          name: 'Iced Hibiscus Berry Tea',
          nameAr: 'شاي الكركديه والتوت المثلج',
          description: 'Ruby hibiscus infusion lightly sweetened with muddled raspberries and citrus.',
          descriptionAr: 'منقوع الكركديه الأحمر المثلج مع التوت الطازج والحمضيات.',
          price: '24.00',
          unit: 'cup',
          prepTimeMins: 3,
          tags: ['Vegan'],
          allergenTags: [],
        },
      ],
    },
  ],

  traditional_majlis: [
    {
      title: 'Karak, Gahwa & Infusions',
      titleAr: 'الكرك والقهوة العربية',
      menuGroup: 'drinks',
      items: [
        {
          name: 'Cardamom & Saffron Karak Pot',
          nameAr: 'دلة كرك بالهيل والزعفران',
          description: 'Slow-simmered black tea with green cardamom pods, saffron threads, and evaporated milk.',
          descriptionAr: 'شاي مطبوخ على نار هادئة مع الهيل الأخضر وخيوط الزعفران والحليب.',
          price: '28.00',
          unit: 'pot',
          prepTimeMins: 5,
          tags: ['Bestseller'],
          allergenTags: ['Dairy'],
        },
        {
          name: 'Qatari Blonde Gahwa & Sukkari Dates',
          nameAr: 'قهوة عربية شقراء مع تمر سكري',
          description: 'Lightly roasted Arabic coffee brewed with cardamom and cloves, served with Sukkari dates.',
          descriptionAr: 'قهوة عربية شقراء محمصة مع الهيل والقرنفل تقدم مع تمر سكري فاخر.',
          price: '32.00',
          unit: 'dallah',
          prepTimeMins: 5,
          tags: ['Vegan', 'Gluten-Free'],
          allergenTags: [],
        },
      ],
    },
    {
      title: 'Majlis Bites & Warm Sweets',
      titleAr: 'مأكولات المجلس والحلويات الشعبية',
      menuGroup: 'sweets',
      items: [
        {
          name: 'Crispy Saffron Luqaimat',
          nameAr: 'لقيمات مقرمشة بالزعفران والدبس',
          description: 'Golden airy dumplings drizzled with date syrup and toasted sesame seeds.',
          descriptionAr: 'لقيمات ذهبية مقرمشة مغطاة بدبس التمر والسمسم المحمص.',
          price: '26.00',
          unit: 'plate',
          prepTimeMins: 7,
          tags: ['Bestseller', 'Vegetarian'],
          allergenTags: ['Gluten', 'Dairy', 'Sesame'],
        },
        {
          name: 'Cheese & Honey Chapati Roll',
          nameAr: 'شباتي الجبن والعسل',
          description: 'Griddled flaky chapati spread with creamy Puck cheese and wildflower honey.',
          descriptionAr: 'خبز شباتي طازج ومورق مدهون بالجبن الكريمي وعسل الزهور.',
          price: '16.00',
          unit: 'roll',
          prepTimeMins: 5,
          tags: ['Vegetarian'],
          allergenTags: ['Gluten', 'Dairy'],
        },
      ],
    },
  ],
};

export async function seedStarterCatalogInTx(
  tx: any,
  restaurantId: string,
  templateId: StarterMenuTemplateId,
): Promise<{ categoriesCreated: number; menuItemsCreated: number }> {
  if (templateId === 'empty') {
    return { categoriesCreated: 0, menuItemsCreated: 0 };
  }

  if (templateId === 'library_sample') {
    const libRows = await tx
      .select()
      .from(globalMenuItems)
      .orderBy(asc(globalMenuItems.createdAt))
      .limit(8);

    if (libRows.length > 0) {
      const existingCats = await tx
        .select()
        .from(categories)
        .where(eq(categories.restaurantId, restaurantId));
      const catByTitle = new Map<string, string>(
        existingCats.map((c: any) => [String(c.title).trim().toLowerCase(), String(c.id)]),
      );

      let categoriesCreated = 0;
      let menuItemsCreated = 0;

      for (let idx = 0; idx < libRows.length; idx++) {
        const lib = libRows[idx];
        const catTitle = (lib.category || 'Featured Menu').trim() || 'Featured Menu';
        const catKey = catTitle.toLowerCase();
        let categoryId = catByTitle.get(catKey);
        if (!categoryId) {
          const [insertedCat] = await tx
            .insert(categories)
            .values({
              restaurantId,
              title: catTitle,
              menuGroup: 'auto',
              isVisible: true,
              order: existingCats.length + categoriesCreated,
            })
            .returning();
          categoryId = insertedCat.id;
          catByTitle.set(catKey, categoryId!);
          categoriesCreated++;
        }

        await tx.insert(menuItems).values({
          categoryId: categoryId!,
          name: lib.name,
          description: lib.description,
          price: String(lib.price || '24.00'),
          unit: lib.unit || 'serving',
          imageUrl: lib.imageUrl || null,
          isAvailable: true,
          tags: lib.tags || [],
          allergenTags: [],
          prepTimeMins: 8,
          order: idx,
        });
        menuItemsCreated++;
      }

      return { categoriesCreated, menuItemsCreated };
    }
    // Fall back cleanly to specialty_cafe if global_menu_items is empty
    templateId = 'specialty_cafe';
  }

  const specs = STARTER_CONCEPT_MENUS[templateId];
  let categoriesCreated = 0;
  let menuItemsCreated = 0;

  for (let cIdx = 0; cIdx < specs.length; cIdx++) {
    const catSpec = specs[cIdx];
    const [insertedCat] = await tx
      .insert(categories)
      .values({
        restaurantId,
        title: catSpec.title,
        titleAr: catSpec.titleAr,
        menuGroup: catSpec.menuGroup,
        isVisible: true,
        order: cIdx,
      })
      .returning();
    categoriesCreated++;

    if (catSpec.items.length > 0) {
      const insertedItems = await tx
        .insert(menuItems)
        .values(
          catSpec.items.map((item, iIdx) => ({
            categoryId: insertedCat.id,
            name: item.name,
            nameAr: item.nameAr,
            description: item.description,
            descriptionAr: item.descriptionAr,
            price: item.price,
            unit: item.unit,
            isAvailable: true,
            tags: item.tags,
            allergenTags: item.allergenTags,
            prepTimeMins: item.prepTimeMins,
            order: iIdx,
          })),
        )
        .returning();
      menuItemsCreated += insertedItems.length;
    }
  }

  return { categoriesCreated, menuItemsCreated };
}
