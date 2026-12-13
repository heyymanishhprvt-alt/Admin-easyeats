import React, { useEffect, useState } from "react";
import {
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { uploadAdminImage } from "../api";
import {
  CUSTOMER_APP_DEV_ORIGIN,
  CUSTOMER_APP_PRE_ORIGIN,
  deleteAllProducts,
  deleteCategory,
  deleteProduct,
  importCustomerCatalogToFirestore,
  saveCategory,
  saveProduct,
  subscribeCategories,
  subscribeProducts,
  toggleProductAvailability,
} from "../lib/firestoreStore";
import type { CatalogueItem, CategoryItem } from "../types";
import { cn, money } from "../utils";

function VegIndicator({ veg }: { veg: boolean }) {
  return (
    <span
      title={veg ? "Vegetarian" : "Non-Vegetarian"}
      className={cn(
        "inline-flex items-center justify-center w-4 h-4 rounded-sm border-[1.5px] flex-shrink-0 bg-white",
        veg ? "border-emerald-600" : "border-red-600"
      )}
    >
      <span className={cn("w-2 h-2 rounded-full", veg ? "bg-emerald-600" : "bg-red-600")} />
    </span>
  );
}

function CategoryModal({
  category,
  onClose,
}: {
  category: CategoryItem | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name || "");
  const [description, setDescription] = useState(category?.description || "");
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? 0));
  const [active, setActive] = useState(category ? category.active : true);
  const [imageUrl, setImageUrl] = useState<string>(category?.imageUrl || "");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr("");
    try {
      const url = await uploadAdminImage("/admin/catalogue/image", file);
      setImageUrl(url);
    } catch (x: any) {
      setErr(x?.message || "Image upload failed");
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await saveCategory(category?.id || null, {
        name,
        description,
        imageUrl: imageUrl.trim() || null,
        sortOrder: parseInt(sortOrder || "0", 10) || 0,
        active,
      });
      onClose();
    } catch (x: any) {
      setErr(x?.message || "Could not save category");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{category ? "Edit Category" : "Add Menu Category"}</h3>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Category Name</label>
            <input
              required
              minLength={2}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Biryanis, Starters, Beverages"
              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Description (optional)</label>
            <input
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short subtitle for customer menu"
              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Display Order</label>
              <input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div className="flex items-end">
              <label className="w-full flex items-center justify-between bg-zinc-50 px-3.5 py-2.5 rounded-xl cursor-pointer">
                <span className="text-xs font-bold text-zinc-700">Active</span>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 accent-red-600"
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase text-zinc-500 block">Category Image (optional)</label>
            <div className="flex gap-2">
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://... or upload"
                className="flex-1 bg-zinc-50 border border-black/5 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500"
              />
              <label className="inline-flex items-center gap-1.5 cursor-pointer bg-zinc-100 hover:bg-zinc-200 text-zinc-800 px-3 py-2 rounded-xl text-xs font-bold">
                <Upload size={13} />
                {uploading ? "..." : "Upload"}
                <input type="file" accept="image/*" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
            </div>
          </div>
        </div>

        {err && <p className="text-xs font-semibold text-rose-600 bg-rose-50 px-3 py-2 rounded-xl">{err}</p>}

        <div className="flex gap-3 pt-1">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl bg-zinc-100 font-bold text-sm text-zinc-700">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || uploading}
            className="flex-1 py-2.5 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? "Saving..." : "Save Category"}
          </button>
        </div>
      </form>
    </div>
  );
}

interface FormState {
  name: string;
  description: string;
  price: string;
  sellingPrice: string;
  category: string;
  isVeg: boolean;
  keywords: string;
  stock: string;
  imageUrl: string;
  isAvailable: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  description: "",
  price: "",
  sellingPrice: "",
  category: "",
  isVeg: true,
  keywords: "",
  stock: "50",
  imageUrl: "",
  isAvailable: true,
};

function ItemModal({
  item,
  categoryDocs,
  categoryNames,
  onClose,
}: {
  item: CatalogueItem | null;
  categoryDocs: CategoryItem[];
  categoryNames: string[];
  onClose: () => void;
}) {
  const [f, setF] = useState<FormState>(
    item
      ? {
          name: item.name,
          description: item.description,
          price: String(item.pricePaise / 100),
          sellingPrice: String(item.sellingPricePaise / 100),
          category: item.category,
          isVeg: item.isVeg,
          keywords: item.keywords.join(", "),
          stock: String(item.stock),
          imageUrl: item.imageUrl || "",
          isAvailable: item.isAvailable,
        }
      : { ...EMPTY_FORM, category: categoryDocs[0]?.name || "" }
  );
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState("");

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr("");
    try {
      const url = await uploadAdminImage("/admin/catalogue/image", file);
      setF((prev) => ({ ...prev, imageUrl: url }));
    } catch (x: any) {
      setErr(x?.message || "Image upload failed");
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const pricePaise = Math.round(parseFloat(f.price) * 100);
    const sellingPricePaise = f.sellingPrice ? Math.round(parseFloat(f.sellingPrice) * 100) : pricePaise;
    const matchedCat = categoryDocs.find((c) => c.name.toLowerCase() === f.category.trim().toLowerCase());

    try {
      await saveProduct(item?.id || null, {
        name: f.name,
        description: f.description,
        pricePaise,
        sellingPricePaise,
        isVeg: f.isVeg,
        category: f.category,
        categoryId: matchedCat?.id,
        keywords: f.keywords
          .split(",")
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k.length >= 2),
        imageUrl: f.imageUrl.trim() || null,
        stock: parseInt(f.stock || "0", 10) || 0,
        isAvailable: f.isAvailable,
      });
      onClose();
    } catch (x: any) {
      setErr(x?.message || "Could not save item");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">{item ? "Edit Menu Item" : "Add Menu Item"}</h3>
          <button type="button" onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <div className="w-24 h-20 rounded-2xl bg-zinc-100 border border-black/5 overflow-hidden flex items-center justify-center flex-shrink-0">
              {f.imageUrl ? (
                <img src={f.imageUrl} alt="Preview" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                <ImageIcon size={24} className="text-zinc-300" />
              )}
            </div>
            <div className="flex-1 space-y-2">
              <label className="inline-flex items-center gap-2 cursor-pointer bg-zinc-100 hover:bg-zinc-200 text-zinc-800 px-4 py-2 rounded-xl text-xs font-bold transition-all">
                <Upload size={14} />
                {uploading ? "Uploading..." : "Upload Photo (max 4 MB)"}
                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploading} />
              </label>
              <input
                type="url"
                value={f.imageUrl}
                onChange={(e) => setF({ ...f, imageUrl: e.target.value })}
                placeholder="Or paste https:// image URL"
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Title</label>
            <input
              required
              minLength={2}
              maxLength={80}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder="Enter item title"
              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Description</label>
            <textarea
              rows={2}
              maxLength={500}
              value={f.description}
              onChange={(e) => setF({ ...f, description: e.target.value })}
              placeholder="Enter item description"
              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 resize-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">MRP (₹)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={f.price}
                onChange={(e) => setF({ ...f, price: e.target.value })}
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Selling (₹)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                value={f.sellingPrice}
                onChange={(e) => setF({ ...f, sellingPrice: e.target.value })}
                placeholder="Same as MRP"
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Stock</label>
              <input
                type="number"
                min="0"
                value={f.stock}
                onChange={(e) => setF({ ...f, stock: e.target.value })}
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Category</label>
              <input
                list="catalogue-categories"
                required
                value={f.category}
                onChange={(e) => setF({ ...f, category: e.target.value })}
                placeholder="Enter or pick category"
                className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
              />
              <datalist id="catalogue-categories">
                {categoryNames.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Dietary Tag</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setF({ ...f, isVeg: true })}
                  className={cn(
                    "py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all",
                    f.isVeg ? "bg-emerald-50 border-emerald-500 text-emerald-700" : "bg-zinc-50 border-transparent text-zinc-500"
                  )}
                >
                  <VegIndicator veg={true} /> Veg
                </button>
                <button
                  type="button"
                  onClick={() => setF({ ...f, isVeg: false })}
                  className={cn(
                    "py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all",
                    !f.isVeg ? "bg-red-50 border-red-500 text-red-700" : "bg-zinc-50 border-transparent text-zinc-500"
                  )}
                >
                  <VegIndicator veg={false} /> Non-Veg
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Search Keywords (comma separated)</label>
            <input
              value={f.keywords}
              onChange={(e) => setF({ ...f, keywords: e.target.value })}
              placeholder="Comma-separated search keywords"
              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <label className="flex items-center justify-between bg-zinc-50 p-3.5 rounded-2xl cursor-pointer">
            <div>
              <p className="text-sm font-bold text-zinc-900">Available to order</p>
              <p className="text-[11px] text-zinc-500">Syncs live to Customer app menu immediately</p>
            </div>
            <input
              type="checkbox"
              checked={f.isAvailable}
              onChange={(e) => setF({ ...f, isAvailable: e.target.checked })}
              className="w-5 h-5 accent-red-600 rounded"
            />
          </label>
        </div>

        {err && <p className="text-xs font-semibold text-rose-600 bg-rose-50 px-3 py-2 rounded-xl">{err}</p>}

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 py-3 rounded-xl bg-zinc-100 font-bold text-sm text-zinc-700 hover:bg-zinc-200">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || uploading}
            className="flex-1 py-3 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50"
          >
            {busy ? "Saving..." : item ? "Save Changes" : "Add Item"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function CataloguePage() {
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [categoryDocs, setCategoryDocs] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("");
  const [editing, setEditing] = useState<CatalogueItem | "new" | null>(null);
  const [editingCategory, setEditingCategory] = useState<CategoryItem | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [rawCatalogJson, setRawCatalogJson] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [deletingItem, setDeletingItem] = useState<CatalogueItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError("");
    const u1 = subscribeProducts(
      (list) => {
        setItems(list);
        setLoading(false);
      },
      (msg) => {
        setError(msg);
        setLoading(false);
      }
    );
    const u2 = subscribeCategories(setCategoryDocs, (msg) => setError(msg));
    return () => {
      u1();
      u2();
    };
  }, []);

  const handleToggleAvailability = async (item: CatalogueItem) => {
    try {
      await toggleProductAvailability(item);
    } catch (e: any) {
      setError(e?.message || "Could not update item");
    }
  };

  const handleDeleteCategory = async (cat: CategoryItem) => {
    try {
      await deleteCategory(cat.id);
      if (activeCategory === cat.name) setActiveCategory("");
    } catch (e: any) {
      setError(e?.message || "Could not delete category");
    }
  };

  const handleDeleteSingleProduct = async () => {
    if (!deletingItem) return;
    setDeletingId(deletingItem.id);
    setError("");
    setImportNotice("");
    try {
      await deleteProduct(deletingItem.id);
      setImportNotice(`Removed "${deletingItem.name}" from live Firestore.`);
      setDeletingItem(null);
    } catch (e: any) {
      setError(e?.message || "Could not delete product");
    } finally {
      setDeletingId(null);
    }
  };

  const handleRemoveAllProducts = async () => {
    setClearingAll(true);
    setError("");
    setImportNotice("");
    try {
      const removed = await deleteAllProducts();
      setImportNotice(
        removed > 0
          ? `Removed all ${removed} food products from live Firestore.`
          : "No food products were found to remove."
      );
      setConfirmClearAll(false);
    } catch (e: any) {
      setError(e?.message || "Could not remove all products");
    } finally {
      setClearingAll(false);
    }
  };

  const handleImportCatalog = async () => {
    setImporting(true);
    setError("");
    setImportNotice("");
    try {
      const res = await importCustomerCatalogToFirestore();
      setImportNotice(
        `Imported ${res.categoriesCount} categories, ${res.productsCount} products, and ${res.couponsCount} coupons into live Firestore.`
      );
    } catch (e: any) {
      setError(e?.message || "Could not import customer catalog");
      setShowJsonImport(true);
    } finally {
      setImporting(false);
    }
  };

  const handleImportPastedJson = async (e: React.FormEvent) => {
    e.preventDefault();
    setImporting(true);
    setError("");
    setImportNotice("");
    try {
      const parsed = JSON.parse(rawCatalogJson);
      const res = await importCustomerCatalogToFirestore(parsed);
      setImportNotice(
        `Imported ${res.categoriesCount} categories, ${res.productsCount} products, and ${res.couponsCount} coupons into live Firestore.`
      );
      setRawCatalogJson("");
      setShowJsonImport(false);
    } catch (e: any) {
      setError(e?.message || "Invalid JSON catalog payload");
    } finally {
      setImporting(false);
    }
  };

  const categoryNames: string[] = Array.from(
    new Set<string>([...categoryDocs.map((c) => c.name), ...items.map((i) => i.category)])
  );

  const filtered = items.filter((i) => {
    if (activeCategory && i.category.toLowerCase() !== activeCategory.toLowerCase()) return false;
    return `${i.name} ${i.category} ${i.description} ${i.keywords.join(" ")}`
      .toLowerCase()
      .includes(query.toLowerCase());
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-bold text-zinc-900">Product Catalogue &amp; Categories</h3>
          <p className="text-xs text-zinc-500 mt-0.5">Changes sync live to the Customer app menu</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {items.length > 0 && (
            <button
              type="button"
              disabled={clearingAll}
              onClick={() => setConfirmClearAll(true)}
              className="inline-flex items-center justify-center gap-2 bg-rose-50 text-rose-700 border border-rose-200 px-4 py-2.5 rounded-2xl text-xs font-bold hover:bg-rose-100 transition-all shadow-sm disabled:opacity-50"
            >
              <Trash2 size={15} />
              Remove All Products ({items.length})
            </button>
          )}
          <button
            type="button"
            disabled={importing}
            onClick={handleImportCatalog}
            className="inline-flex items-center justify-center gap-2 bg-emerald-600 text-white px-4 py-2.5 rounded-2xl text-xs font-bold hover:bg-emerald-700 transition-all shadow-sm disabled:opacity-50"
          >
            <Download size={15} />
            {importing ? "Importing..." : "Import Customer Catalog (16 Categories & 47 Items)"}
          </button>
          <button
            type="button"
            onClick={() => setEditingCategory("new")}
            className="inline-flex items-center justify-center gap-2 bg-zinc-900 text-white px-4 py-2.5 rounded-2xl text-xs font-bold hover:bg-black transition-all shadow-sm"
          >
            <FolderPlus size={15} />
            Add Category
          </button>
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="inline-flex items-center justify-center gap-2 bg-red-600 text-white px-5 py-2.5 rounded-2xl text-sm font-bold hover:bg-red-700 transition-all shadow-sm"
          >
            <Plus size={16} />
            Add Menu Item
          </button>
        </div>
      </div>

      {importNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
          {importNotice}
        </div>
      )}

      {/* Live Shared Categories Strip */}
      <div className="bg-white rounded-3xl border border-black/5 shadow-sm p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Menu Categories ({categoryDocs.length})
          </p>
          {activeCategory && (
            <button
              type="button"
              onClick={() => setActiveCategory("")}
              className="text-xs font-semibold text-red-600 hover:underline"
            >
              Show all categories
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveCategory("")}
            className={cn(
              "px-3.5 py-1.5 rounded-full text-xs font-bold transition-all",
              activeCategory === "" ? "bg-red-600 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
            )}
          >
            All ({items.length})
          </button>
          {categoryDocs.map((cat) => (
            <div
              key={cat.id}
              className={cn(
                "inline-flex items-center gap-1.5 pl-3.5 pr-1.5 py-1 rounded-full text-xs font-bold border transition-all",
                activeCategory === cat.name
                  ? "bg-red-50 border-red-300 text-red-700"
                  : cat.active
                    ? "bg-zinc-50 border-black/5 text-zinc-700"
                    : "bg-zinc-50 border-black/5 text-zinc-400 line-through"
              )}
            >
              <button type="button" onClick={() => setActiveCategory(cat.name)}>
                {cat.name}
              </button>
              <button
                type="button"
                onClick={() => setEditingCategory(cat)}
                title="Edit category"
                className="p-1 rounded-full hover:bg-black/5 text-zinc-500"
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteCategory(cat)}
                title="Delete category"
                className="p-1 rounded-full hover:bg-rose-100 text-rose-500"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="relative max-w-md">
        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" />
        <input
          type="text"
          placeholder="Search by title, category, or keyword..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full pl-11 pr-4 py-2.5 bg-white border border-black/5 rounded-2xl text-sm shadow-sm outline-none focus:ring-2 focus:ring-red-500"
        />
      </div>

      {error && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold">{error}</div>}

      {loading ? (
        <div className="py-12 text-center text-sm text-zinc-400">Loading live catalogue...</div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center space-y-3">
          <ImageIcon size={34} className="mx-auto text-zinc-300" />
          <div>
            <p className="text-sm font-bold text-zinc-800">No menu items yet</p>
            <p className="text-xs text-zinc-500 mt-1">Add your first dish with INR pricing and photos to publish directly to the Customer app.</p>
          </div>
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="inline-flex items-center gap-2 bg-red-600 text-white px-5 py-2.5 rounded-2xl text-xs font-bold hover:bg-red-700 transition-all"
          >
            <Plus size={15} />
            Add First Item
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <p className="text-sm font-medium text-zinc-700">No menu items match the current filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((item) => (
            <div
              key={item.id}
              className={cn(
                "bg-white rounded-3xl border border-black/5 shadow-sm overflow-hidden flex flex-col transition-all",
                !item.isAvailable && "opacity-65"
              )}
            >
              <div className="relative h-44 bg-zinc-100">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-zinc-300">
                    <ImageIcon size={36} />
                  </div>
                )}
                <div className="absolute top-3 left-3 flex items-center gap-1.5">
                  <span className="bg-white/95 backdrop-blur px-2.5 py-1 rounded-full text-[11px] font-bold text-zinc-700 shadow-sm">
                    {item.category}
                  </span>
                  {!item.isAvailable && (
                    <span className="bg-rose-600 text-white px-2.5 py-1 rounded-full text-[11px] font-bold shadow-sm">
                      Hidden
                    </span>
                  )}
                </div>
                <div className="absolute top-3 right-3">
                  <VegIndicator veg={item.isVeg} />
                </div>
              </div>

              <div className="p-5 flex-1 flex flex-col">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <h4 className="font-bold text-zinc-900 text-base leading-snug">{item.name}</h4>
                  <span className="text-xs font-semibold text-zinc-400 whitespace-nowrap">Stock: {item.stock}</span>
                </div>
                <p className="text-xs text-zinc-500 line-clamp-2 mb-3 flex-1">{item.description || "No description"}</p>

                {item.keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1 mb-4">
                    {item.keywords.slice(0, 5).map((kw) => (
                      <span key={kw} className="px-2 py-0.5 bg-zinc-100 text-zinc-600 rounded-md text-[10px] font-semibold">
                        #{kw}
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between pt-3 border-t border-black/5">
                  <div className="flex items-baseline gap-2">
                    <span className="text-lg font-black text-zinc-900">{money(item.sellingPricePaise)}</span>
                    {item.pricePaise > item.sellingPricePaise && (
                      <span className="text-xs text-zinc-400 line-through">{money(item.pricePaise)}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleAvailability(item)}
                      title={item.isAvailable ? "Hide from menu" : "Show on menu"}
                      className="p-2 rounded-xl bg-zinc-100 text-zinc-600 hover:bg-zinc-200 transition-all"
                    >
                      {item.isAvailable ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingItem(item)}
                      disabled={deletingId === item.id}
                      title="Delete product"
                      className="p-2 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 transition-all disabled:opacity-50"
                    >
                      <Trash2 size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(item)}
                      className="px-3.5 py-2 rounded-xl bg-red-50 text-red-600 text-xs font-bold hover:bg-red-100 transition-all"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <ItemModal
          item={editing === "new" ? null : editing}
          categoryDocs={categoryDocs}
          categoryNames={categoryNames}
          onClose={() => setEditing(null)}
        />
      )}

      {editingCategory && (
        <CategoryModal
          category={editingCategory === "new" ? null : editingCategory}
          onClose={() => setEditingCategory(null)}
        />
      )}

      {showJsonImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
          onClick={() => setShowJsonImport(false)}
        >
          <form
            onSubmit={handleImportPastedJson}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl w-full max-w-lg shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">Import Catalog JSON</h3>
              <button
                type="button"
                onClick={() => setShowJsonImport(false)}
                className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-zinc-600 leading-relaxed">
              Cross-origin or session protection blocked direct auto-fetch. Open the Customer App catalog URL below, copy
              the JSON response, and paste it here to import all categories, products, and coupons immediately:
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={`${CUSTOMER_APP_PRE_ORIGIN}/api/catalog`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-zinc-800"
              >
                <ExternalLink size={12} /> Open Shared /api/catalog
              </a>
              <a
                href={`${CUSTOMER_APP_DEV_ORIGIN}/api/catalog`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-zinc-800"
              >
                <ExternalLink size={12} /> Open Dev /api/catalog
              </a>
            </div>
            <textarea
              required
              rows={7}
              value={rawCatalogJson}
              onChange={(e) => setRawCatalogJson(e.target.value)}
              placeholder='{"categories":[...],"products":[...],"coupons":[...]}'
              className="w-full bg-zinc-50 border border-black/10 rounded-xl p-3 text-xs font-mono outline-none focus:ring-2 focus:ring-red-500"
            />
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowJsonImport(false)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-100 font-bold text-sm text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importing}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                {importing ? "Importing..." : "Import Catalog JSON"}
              </button>
            </div>
          </form>
        </div>
      )}
      {confirmClearAll && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
          onClick={() => !clearingAll && setConfirmClearAll(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-zinc-900">Remove All Food Products?</h3>
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setConfirmClearAll(false)}
                className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-zinc-600 leading-relaxed">
              This will permanently delete all <span className="font-bold text-zinc-900">{items.length}</span> food
              products from your shared live Firestore database and remove them from the Customer app menu immediately.
              Categories will be kept.
            </p>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setConfirmClearAll(false)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-100 font-bold text-sm text-zinc-700 hover:bg-zinc-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={handleRemoveAllProducts}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white font-bold text-sm hover:bg-rose-700 disabled:opacity-50"
              >
                {clearingAll ? "Removing..." : `Remove All (${items.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
          onClick={() => !deletingId && setDeletingItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl w-full max-w-sm shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-zinc-900">Delete Menu Item?</h3>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setDeletingItem(null)}
                className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-zinc-600">
              Permanently remove <span className="font-bold text-zinc-900">{deletingItem.name}</span> from live
              Firestore?
            </p>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setDeletingItem(null)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-100 font-bold text-sm text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleDeleteSingleProduct}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white font-bold text-sm hover:bg-rose-700 disabled:opacity-50"
              >
                {deletingId ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
