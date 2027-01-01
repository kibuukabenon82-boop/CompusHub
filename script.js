const supabaseUrl = window.COMPUSHUB_SUPABASE_URL;
const supabaseKey = window.COMPUSHUB_SUPABASE_KEY;
const productImageBucket = "product-images";
const db = window.supabase?.createClient && supabaseUrl && !supabaseUrl.includes("YOUR-PROJECT")
  ? window.supabase.createClient(supabaseUrl, supabaseKey)
  : null;

let products = [];
let orders = [];
let temporaryPhotoUrl = null;

const cart = new Map();
let activeCategory = "All";
let searchQuery = "";

const productGrid = document.querySelector("#product-grid");
const catalogTitle = document.querySelector("#catalog-title");
const cartCount = document.querySelector("#cart-count");
const cartItems = document.querySelector("#cart-items");
const cartTotal = document.querySelector("#cart-total");
const cartDrawer = document.querySelector("#cart-drawer");
const overlay = document.querySelector("#overlay");
const checkoutModal = document.querySelector("#checkout-modal");
const checkoutTotal = document.querySelector("#checkout-total");
const checkoutButton = document.querySelector("#checkout-button");
const toast = document.querySelector("#toast");
const adminModal = document.querySelector("#admin-modal");
const trackingModal = document.querySelector("#tracking-modal");

const formatPrice = (amount) => `UGX ${amount.toLocaleString("en-UG")}`;
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
})[character]);

function renderProducts() {
  const filtered = products.filter((product) => {
    const matchesCategory = activeCategory === "All" || product.category === activeCategory;
    const matchesSearch = `${product.name} ${product.category}`.toLowerCase().includes(searchQuery);
    return matchesCategory && matchesSearch;
  });

  catalogTitle.textContent = searchQuery ? `Results for "${searchQuery}"` : activeCategory === "All" ? "Popular this week" : `${activeCategory} essentials`;

  productGrid.innerHTML = filtered.length ? filtered.map((product) => `
    <article class="product-card">
      <div class="product-image">
        <span class="product-badge">${escapeHtml(product.badge)}</span>
        ${product.image_path
          ? `<img class="product-photo" src="${escapeHtml(getProductImageUrl(product.image_path))}" alt="${escapeHtml(product.name)}" loading="lazy">`
          : `<span aria-hidden="true">${escapeHtml(product.icon)}</span>`}
      </div>
      <div class="product-info">
        <span class="product-category">${escapeHtml(product.category)}</span>
        <h3>${escapeHtml(product.name)}</h3>
        <div class="product-bottom">
          <span class="product-price">${formatPrice(product.price)}</span>
          <button class="add-button" type="button" data-add="${escapeHtml(product.id)}" aria-label="Add ${escapeHtml(product.name)} to cart">+</button>
        </div>
      </div>
    </article>
  `).join("") : `<div class="empty-cart"><p>No products match your search.</p></div>`;
}

function getCartCount() {
  return [...cart.values()].reduce((sum, item) => sum + item.quantity, 0);
}

function getCartTotal() {
  return [...cart.values()].reduce((sum, item) => sum + item.price * item.quantity, 0);
}

function getProductImageUrl(imagePath) {
  if (!db || !imagePath) return "";
  return db.storage.from(productImageBucket).getPublicUrl(imagePath).data.publicUrl;
}

async function uploadProductPhoto(file) {
  const allowedTypes = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  if (!allowedTypes[file.type]) throw new Error("Choose a JPG, PNG, or WebP photo.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Product photos must be 5 MB or smaller.");

  const fileId = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const imagePath = `${fileId}.${allowedTypes[file.type]}`;
  const { error } = await db.storage.from(productImageBucket).upload(imagePath, file, {
    cacheControl: "3600",
    contentType: file.type,
    upsert: false
  });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return imagePath;
}

function showProductPhotoPreview(imagePath = "", file = null) {
  const preview = document.querySelector("#product-photo-preview");
  if (!preview) return;
  if (temporaryPhotoUrl) URL.revokeObjectURL(temporaryPhotoUrl);
  temporaryPhotoUrl = file ? URL.createObjectURL(file) : null;
  const imageUrl = temporaryPhotoUrl || getProductImageUrl(imagePath);
  preview.innerHTML = imageUrl
    ? `<img src="${escapeHtml(imageUrl)}" alt="Product photo preview">`
    : `<span>No photo selected</span>`;
}

async function loadDatabase() {
  try {
    if (!db) throw new Error("Supabase is not configured");
    const { data, error } = await db.from("products").select("*").order("sort_order").order("id");
    if (error) throw error;
    products = data;
  } catch (error) {
    const message = error.message === "Supabase is not configured"
      ? "Add your Supabase project URL in supabase-config.js"
      : error.code === "PGRST205" || error.code === "42P01"
        ? "Run supabase/schema.sql in your Supabase SQL Editor"
        : "Could not connect to Supabase";
    showToast(message);
  }
  renderProducts();
  renderCart();
}

async function loadAdminData() {
  const [productResult, orderResult] = await Promise.all([
    db.from("products").select("*").order("sort_order").order("id"),
    db.from("orders").select("*").order("created_at", { ascending: false })
  ]);
  if (productResult.error) throw productResult.error;
  if (orderResult.error) throw orderResult.error;
  products = productResult.data;
  orders = orderResult.data;
  renderProducts();
  renderAdminOverview();
  renderAdminProducts();
  renderAdminOrders();
}

async function saveProduct(product) {
  const current = products.find((item) => String(item.id) === String(product.id));
  const { error } = await db.from("products").upsert({
    ...product,
    sort_order: current?.sort_order ?? products.length + 1
  });
  if (error) throw error;
}

async function deleteProduct(id) {
  const product = products.find((item) => String(item.id) === String(id));
  const { error } = await db.from("products").delete().eq("id", id);
  if (error) throw error;
  if (product?.image_path) {
    const { error: storageError } = await db.storage.from(productImageBucket).remove([product.image_path]);
    if (storageError) console.warn("Could not remove product photo:", storageError.message);
  }
}

async function saveOrder(order) {
  const orderParams = {
    p_customer: order.customer,
    p_phone: order.phone,
    p_location: order.location,
    p_address: order.address,
    p_items: order.items.map(({ id, quantity }) => ({ id: String(id), quantity }))
  };
  const { data, error } = await db.rpc("place_order", {
    ...orderParams,
    p_customer_email: order.email
  });
  if (!error) return { id: data[0].order_id, total: data[0].order_total, emailSaved: true };
  if (error.code !== "PGRST202") throw error;

  const { data: legacyData, error: legacyError } = await db.rpc("place_order", orderParams);
  if (legacyError) throw legacyError;
  return { id: legacyData[0].order_id, total: legacyData[0].order_total, emailSaved: false };
}

async function updateOrderStatus(id, status, statusMessage) {
  const { data, error } = await db.from("orders").update({
    status,
    status_message: statusMessage
  }).eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("No order was updated. Check the admin order-update permissions.");
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => toast.classList.remove("show"), 1800);
}

function renderCart() {
  const count = getCartCount();
  const total = getCartTotal();
  cartCount.textContent = count;
  cartTotal.textContent = formatPrice(total);
  checkoutTotal.textContent = formatPrice(total);
  checkoutButton.disabled = count === 0;

  if (!count) {
    cartItems.innerHTML = `<div class="empty-cart"><div><span style="font-size:48px">🛒</span><p>Your cart is empty</p></div></div>`;
    return;
  }

  cartItems.innerHTML = [...cart.values()].map((item) => `
    <div class="cart-item">
      <div class="cart-item-icon">${item.icon}</div>
      <div>
        <h3>${item.name}</h3>
        <span class="cart-item-price">${formatPrice(item.price)}</span>
        <div class="quantity">
          <button type="button" data-decrease="${item.id}" aria-label="Decrease quantity">−</button>
          <strong>${item.quantity}</strong>
          <button type="button" data-increase="${item.id}" aria-label="Increase quantity">+</button>
        </div>
      </div>
      <button class="remove-item" type="button" data-remove="${item.id}" aria-label="Remove ${item.name}">&times;</button>
    </div>
  `).join("");
}

function openCart() {
  closeAdmin();
  closeTracking();
  checkoutModal.classList.remove("open");
  checkoutModal.setAttribute("aria-hidden", "true");
  cartDrawer.classList.add("open");
  overlay.classList.add("show");
  cartDrawer.setAttribute("aria-hidden", "false");
}

function closeCart() {
  cartDrawer.classList.remove("open");
  overlay.classList.remove("show");
  cartDrawer.setAttribute("aria-hidden", "true");
}

function setCategory(category) {
  activeCategory = category;
  searchQuery = "";
  document.querySelector("#site-search").value = "";
  document.querySelectorAll("[data-category]").forEach((button) => {
    button.classList.toggle("active", button.dataset.category === category);
  });
  document.querySelectorAll(".filter-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.category === category);
  });
  renderProducts();
  document.querySelector("#catalog").scrollIntoView({ behavior: "smooth" });
}

productGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-add]");
  if (!button) return;
  const product = products.find((item) => String(item.id) === button.dataset.add);
  if (!product) return;
  const id = String(product.id);
  const existing = cart.get(id);
  cart.set(id, existing ? { ...existing, quantity: existing.quantity + 1 } : { ...product, quantity: 1 });
  renderCart();
  showToast(`${product.name} added to cart`);
});

cartItems.addEventListener("click", (event) => {
  const increase = event.target.closest("[data-increase]");
  const decrease = event.target.closest("[data-decrease]");
  const remove = event.target.closest("[data-remove]");
  const button = increase || decrease || remove;
  if (!button) return;
  const id = increase?.dataset.increase || decrease?.dataset.decrease || remove?.dataset.remove;
  if (increase) cart.get(id).quantity += 1;
  if (decrease) {
    cart.get(id).quantity -= 1;
    if (cart.get(id).quantity <= 0) cart.delete(id);
  }
  if (remove) cart.delete(id);
  renderCart();
});

document.querySelector("#open-cart").addEventListener("click", openCart);
document.querySelector("#close-cart").addEventListener("click", closeCart);
overlay.addEventListener("click", closeCart);

document.querySelector("#search-form").addEventListener("submit", (event) => {
  event.preventEventDefault?.();
  event.preventDefault();
  searchQuery = document.querySelector("#site-search").value.trim().toLowerCase();
  activeCategory = "All";
  document.querySelectorAll(".filter-button").forEach((button) => button.classList.toggle("active", button.dataset.category === "All"));
  renderProducts();
  document.querySelector("#catalog").scrollIntoView({ behavior: "smooth" });
});

document.querySelectorAll(".filter-button").forEach((button) => {
  button.addEventListener("click", () => setCategory(button.dataset.category));
});
document.querySelectorAll(".category-card").forEach((button) => {
  button.addEventListener("click", () => setCategory(button.dataset.category));
});
document.querySelector("[data-category-link]").addEventListener("click", (event) => setCategory(event.currentTarget.dataset.categoryLink));

document.querySelector("#checkout-button").addEventListener("click", () => {
  if (!getCartCount()) return;
  closeCart();
  checkoutModal.classList.add("open");
  checkoutModal.setAttribute("aria-hidden", "false");
});

function closeCheckout() {
  checkoutModal.classList.remove("open");
  checkoutModal.setAttribute("aria-hidden", "true");
  window.setTimeout(() => {
    document.querySelector("#checkout-form-view").hidden = false;
    document.querySelector("#order-confirmation").hidden = true;
  }, 200);
}

document.querySelector("#close-checkout").addEventListener("click", closeCheckout);
checkoutModal.addEventListener("click", (event) => {
  if (event.target === checkoutModal) closeCheckout();
});

document.querySelector("#checkout-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const errorElement = document.querySelector("#checkout-error");
  errorElement.hidden = true;
  const formData = new FormData(form);
  const name = formData.get("name").trim();
  const orderItems = [...cart.values()].map((item) => ({
    id: item.id,
    name: item.name,
    price: item.price,
    quantity: item.quantity
  }));
  const order = {
    customer: name,
    phone: formData.get("phone"),
    email: formData.get("email").trim(),
    location: formData.get("location"),
    address: formData.get("address"),
    items: orderItems,
    total: getCartTotal()
  };
  try {
    const saved = await saveOrder(order);
    order.id = saved.id;
    order.total = saved.total;
    order.customer_email = saved.emailSaved ? order.email : null;
    orders.unshift(order);
  } catch (error) {
    console.error("Could not place order:", error);
    const errorCode = error.code ? ` (${error.code})` : "";
    const setupHint = error.code === "PGRST202" || error.code === "42883"
      ? " Check that the order SQL setup was run successfully in Supabase."
      : error.code === "42501"
        ? " Supabase denied access to the order function; check its grants."
        : "";
    errorElement.textContent = `Could not place order${errorCode}: ${error.message || "Unknown Supabase error."}${setupHint}`;
    errorElement.hidden = false;
    return;
  }
  document.querySelector("#customer-name").textContent = name.split(" ")[0] || "student";
  document.querySelector("#order-number").textContent = order.id;
  document.querySelector("#order-confirmation-status").innerHTML = `Status: <strong>New</strong>`;
  document.querySelector("#checkout-form-view").hidden = true;
  document.querySelector("#order-confirmation").hidden = false;
  cart.clear();
  renderCart();
  form.reset();
  if (!order.customer_email) showToast("Order placed. Email receipt setup is still pending.");
});

document.querySelector("#continue-shopping").addEventListener("click", closeCheckout);
function openOrderTracking() {
  closeCart();
  closeCheckout();
  closeAdmin();
  document.querySelector("#tracking-error").hidden = true;
  document.querySelector("#tracking-result").hidden = true;
  trackingModal.classList.add("open");
  trackingModal.setAttribute("aria-hidden", "false");
  trackingModal.querySelector('[name="orderId"]').focus();
}

function closeTracking() {
  trackingModal.classList.remove("open");
  trackingModal.setAttribute("aria-hidden", "true");
}

document.querySelector("#open-order-tracking").addEventListener("click", openOrderTracking);
document.querySelector("#close-tracking").addEventListener("click", closeTracking);
trackingModal.addEventListener("click", (event) => {
  if (event.target === trackingModal) closeTracking();
});

document.querySelector("#tracking-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const orderId = formData.get("orderId").trim();
  const phone = formData.get("phone").trim();
  const errorElement = document.querySelector("#tracking-error");
  const result = document.querySelector("#tracking-result");
  errorElement.hidden = true;
  result.hidden = true;

  try {
    const { data, error } = await db.rpc("track_order", {
      p_order_id: orderId,
      p_phone: phone
    });
    if (error) throw error;
    if (!data?.length) throw new Error("No order matches that order number and phone number.");
    const order = data[0];
    result.innerHTML = `
      <h3>Order ${escapeHtml(order.order_id)}</h3>
      <span class="tracking-status">${escapeHtml(order.status)}</span>
      ${order.status_message
        ? `<p class="tracking-message"><strong>Admin update:</strong><br>${escapeHtml(order.status_message)}</p>`
        : `<p class="tracking-message">No additional update from the admin yet.</p>`}
    `;
    result.hidden = false;
  } catch (error) {
    errorElement.textContent = error.message || "Could not find that order.";
    errorElement.hidden = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeCart();
    closeCheckout();
    closeAdmin();
    closeTracking();
  }
});

async function openAdmin() {
  closeCart();
  closeTracking();
  checkoutModal.classList.remove("open");
  checkoutModal.setAttribute("aria-hidden", "true");
  document.querySelector("#admin-login").hidden = false;
  document.querySelector("#admin-dashboard").hidden = true;
  document.querySelector("#admin-login-error").hidden = true;
  adminModal.classList.add("open");
  adminModal.setAttribute("aria-hidden", "false");
  if (!db) return showAdminLoginError("Add your Supabase project URL in supabase-config.js");
  try {
    const { data: { session }, error } = await db.auth.getSession();
    if (error) throw error;
    if (session) await showAdminDashboard();
    else document.querySelector("#admin-email").focus();
  } catch (error) {
    showAdminLoginError(error.message || "Could not connect to Supabase.");
  }
}

function closeAdmin() {
  adminModal.classList.remove("open");
  adminModal.setAttribute("aria-hidden", "true");
}

function showAdminLoginError(message) {
  const error = document.querySelector("#admin-login-error");
  error.textContent = message;
  error.hidden = false;
}

async function showAdminDashboard() {
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) throw new Error("Please sign in again.");
  if (user.app_metadata?.role !== "admin") {
    await db.auth.signOut();
    throw new Error("This account does not have admin access.");
  }
  await loadAdminData();
  document.querySelector("#admin-login").hidden = true;
  document.querySelector("#admin-dashboard").hidden = false;
}

function renderAdminOverview() {
  const revenue = orders.reduce((sum, order) => sum + order.total, 0);
  const pending = orders.filter((order) => order.status !== "Delivered").length;
  document.querySelector("#admin-overview").innerHTML = `
    <div class="admin-header"><h3 id="admin-title">Dashboard overview</h3></div>
    <div class="stats-grid">
      <div class="stat-card"><span>Products</span><strong>${products.length}</strong></div>
      <div class="stat-card"><span>Orders</span><strong>${orders.length}</strong></div>
      <div class="stat-card"><span>Revenue</span><strong>${formatPrice(revenue)}</strong></div>
    </div>
    <div class="stat-card"><span>Orders needing attention</span><strong>${pending}</strong></div>
  `;
}

function renderAdminProducts() {
  document.querySelector("#admin-products").innerHTML = `
    <div class="admin-header"><h3>Products</h3><button class="admin-primary" id="add-product" type="button">+ Add product</button></div>
    <div class="product-editor" id="product-editor">
      <form class="product-editor-form" id="product-editor-form">
        <input type="hidden" name="id" />
        <label>Product name<input name="name" required /></label>
        <label>Category<select name="category" required><option>Food</option><option>Tech</option><option>Books</option><option>Hostel</option></select></label>
        <label>Price (UGX)<input name="price" type="number" min="0" required /></label>
        <label>Icon / emoji<input name="icon" maxlength="4" required /></label>
        <label>Badge<input name="badge" /></label>
        <label class="product-photo-field">Product photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /><small>JPG, PNG, or WebP, up to 5 MB</small></label>
        <div class="product-photo-preview" id="product-photo-preview"><span>No photo selected</span></div>
        <div class="editor-actions"><button class="secondary-button" id="cancel-product" type="button">Cancel</button><button class="admin-primary" type="submit">Save product</button></div>
      </form>
    </div>
    <table class="admin-table">
      <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Actions</th></tr></thead>
      <tbody>${products.map((product) => `
        <tr>
          <td>${escapeHtml(product.icon)} ${escapeHtml(product.name)}</td><td>${escapeHtml(product.category)}</td><td>${formatPrice(product.price)}</td>
          <td><div class="admin-table-actions">
            <button class="table-button" type="button" data-edit-product="${product.id}">Edit</button>
            <button class="table-button danger" type="button" data-delete-product="${product.id}">Delete</button>
          </div></td>
        </tr>`).join("")}</tbody>
    </table>
  `;

  document.querySelector("#add-product").addEventListener("click", () => {
    const editor = document.querySelector("#product-editor");
    const form = document.querySelector("#product-editor-form");
    form.reset();
    form.elements.id.value = "";
    form.elements.icon.value = "🛍️";
    showProductPhotoPreview();
    editor.classList.add("open");
  });

  document.querySelector("#cancel-product").addEventListener("click", () => {
    document.querySelector("#product-editor").classList.remove("open");
  });

  document.querySelector("#product-editor-form").elements.photo.addEventListener("change", (event) => {
    showProductPhotoPreview("", event.currentTarget.files[0] || null);
  });

  document.querySelector("#product-editor-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const id = formData.get("id");
    const existingProduct = products.find((item) => String(item.id) === String(id));
    const photo = formData.get("photo");
    let uploadedImagePath = "";
    let productSaved = false;
    const product = {
      id: id || String(Date.now()),
      name: formData.get("name").trim(),
      category: formData.get("category"),
      price: Number(formData.get("price")),
      icon: formData.get("icon").trim(),
      badge: formData.get("badge").trim() || "New"
    };
    try {
      product.image_path = existingProduct?.image_path || null;
      if (photo instanceof File && photo.size > 0) {
        uploadedImagePath = await uploadProductPhoto(photo);
        product.image_path = uploadedImagePath;
      }
      await saveProduct(product);
      productSaved = true;
      if (uploadedImagePath && existingProduct?.image_path) {
        const { error } = await db.storage.from(productImageBucket).remove([existingProduct.image_path]);
        if (error) console.warn("Could not remove previous product photo:", error.message);
      }
      showProductPhotoPreview();
      await loadAdminData();
      showToast("Product saved");
    } catch (error) {
      if (uploadedImagePath && !productSaved) {
        await db.storage.from(productImageBucket).remove([uploadedImagePath]);
      }
      const missingImageColumn = (error.code === "42703" || error.code === "PGRST204")
        && error.message?.includes("image_path");
      showToast(missingImageColumn
        ? "Run supabase/product-images-migration.sql in Supabase SQL Editor"
        : error.message || "Could not save product");
    }
  });

  document.querySelector("#admin-products").onclick = async (event) => {
    const editButton = event.target.closest("[data-edit-product]");
    const deleteButton = event.target.closest("[data-delete-product]");
    if (editButton) {
      const product = products.find((item) => String(item.id) === editButton.dataset.editProduct);
      const form = document.querySelector("#product-editor-form");
      form.elements.id.value = product.id;
      form.elements.name.value = product.name;
      form.elements.category.value = product.category;
      form.elements.price.value = product.price;
      form.elements.icon.value = product.icon;
      form.elements.badge.value = product.badge;
      form.elements.photo.value = "";
      showProductPhotoPreview(product.image_path);
      document.querySelector("#product-editor").classList.add("open");
    }
    if (deleteButton) {
      try {
        await deleteProduct(deleteButton.dataset.deleteProduct);
        await loadAdminData();
        showToast("Product deleted");
      } catch {
        showToast("Could not delete product");
      }
    }
  };
}

function renderAdminOrders() {
  document.querySelector("#admin-orders").innerHTML = `
    <div class="admin-header"><h3>Orders</h3></div>
    ${orders.length ? `<table class="admin-table">
      <thead><tr><th>Order</th><th>Customer</th><th>Location</th><th>Total</th><th>Status &amp; customer update</th></tr></thead>
      <tbody>${orders.map((order) => `
        <tr>
          <td><strong>${escapeHtml(order.id)}</strong></td>
          <td>${escapeHtml(order.customer)}<br><small>${escapeHtml(order.phone)}</small><br><small>${escapeHtml(order.customer_email || order.email || "No email saved")}</small></td>
          <td>${escapeHtml(order.location)}<br><small>${escapeHtml(order.address)}</small></td>
          <td>${formatPrice(order.total)}</td>
          <td>
            <div class="admin-order-update" data-order-update="${escapeHtml(order.id)}">
              <select class="status-select" data-order-status="${escapeHtml(order.id)}">
                ${["New","Preparing","Out for delivery","Delivered","Cancelled"].map((status) => `<option${order.status === status ? " selected" : ""}>${status}</option>`).join("")}
              </select>
              <input type="text" maxlength="240" data-order-message="${escapeHtml(order.id)}" value="${escapeHtml(order.status_message || "")}" placeholder="Customer update" aria-label="Customer update for ${escapeHtml(order.id)}" />
              <button class="admin-order-save" type="button" data-save-order-status="${escapeHtml(order.id)}">Save & notify</button>
              <button class="admin-order-save" type="button" data-email-receipt="${escapeHtml(order.id)}"${order.customer_email || order.email ? "" : " disabled"}>Email receipt</button>
              <small class="order-update-error" data-order-error="${escapeHtml(order.id)}" role="alert" hidden></small>
              <small class="order-update-error" data-receipt-error="${escapeHtml(order.id)}" role="alert" hidden></small>
            </div>
          </td>
        </tr>`).join("")}</tbody>
    </table>` : `<div class="stat-card"><span>No orders yet</span><strong>0</strong></div>`}
  `;

  document.querySelector("#admin-orders").querySelectorAll("[data-save-order-status]").forEach((button) => {
    button.addEventListener("click", async () => {
      const order = orders.find((item) => item.id === button.dataset.saveOrderStatus);
      const update = button.closest("[data-order-update]");
      const status = update.querySelector("[data-order-status]").value;
      const statusMessage = update.querySelector("[data-order-message]").value.trim();
      const previousStatus = order.status;
      const previousMessage = order.status_message || "";
      const errorElement = update.querySelector("[data-order-error]");
      errorElement.hidden = true;
      order.status = status;
      order.status_message = statusMessage;
      button.disabled = true;
      try {
        await updateOrderStatus(order.id, status, statusMessage);
        renderAdminOverview();
        showToast(`Order ${order.id} status and update saved`);
      } catch (error) {
        order.status = previousStatus;
        order.status_message = previousMessage;
        update.querySelector("[data-order-status]").value = previousStatus;
        update.querySelector("[data-order-message]").value = previousMessage;
        const message = error.code === "42703" || error.code === "PGRST204"
          ? "The status_message column is missing. Run supabase/schema.sql in your Supabase SQL Editor."
          : error.code === "42501"
            ? "Supabase denied the update. Confirm this admin account has the admin role and the orders_admin_update policy is installed."
            : error.message || "Could not update order status.";
        errorElement.textContent = message;
        errorElement.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelector("#admin-orders").querySelectorAll("[data-email-receipt]").forEach((button) => {
    button.addEventListener("click", async () => {
      const order = orders.find((item) => String(item.id) === button.dataset.emailReceipt);
      const update = button.closest("[data-order-update]");
      const errorElement = update.querySelector("[data-receipt-error]");
      errorElement.hidden = true;
      button.disabled = true;
      try {
        const { data, error } = await db.functions.invoke("quick-action", {
          body: { orderId: order.id }
        });
        if (error) {
          let message = error.message || "Could not send receipt.";
          if (error.context instanceof Response) {
            const responseBody = await error.context.clone().json().catch(() => null);
            if (typeof responseBody?.error === "string") message = responseBody.error;
          }
          throw new Error(message);
        }
        if (data?.error) throw new Error(data.error);
        showToast(`Receipt sent to ${order.customer_email || order.email}`);
      } catch (error) {
        const message = error.message?.includes("Failed to send a request to the Edge Function")
          ? "The quick-action Edge Function is not deployed or is unreachable."
          : error.message || "Could not send receipt.";
        errorElement.textContent = message;
        errorElement.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  });
}

document.querySelector("#open-admin").addEventListener("click", openAdmin);
document.querySelector("#close-admin").addEventListener("click", closeAdmin);
document.querySelector("#admin-login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const emailInput = document.querySelector("#admin-email");
  const passwordInput = document.querySelector("#admin-password");
  const submitButton = event.currentTarget.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const { error } = await db.auth.signInWithPassword({ email: emailInput.value, password: passwordInput.value });
    if (error) throw error;
    passwordInput.value = "";
    await showAdminDashboard();
  } catch (error) {
    showAdminLoginError(error.message || "Sign-in failed.");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#admin-logout").addEventListener("click", async () => {
  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;
    document.querySelector("#admin-dashboard").hidden = true;
    document.querySelector("#admin-login").hidden = false;
    document.querySelector("#admin-email").value = "";
    document.querySelector("#admin-password").value = "";
    document.querySelector("#admin-login-error").hidden = true;
    showToast("Signed out");
  } catch {
    showToast("Could not sign out");
  }
});
adminModal.addEventListener("click", (event) => {
  if (event.target === adminModal) closeAdmin();
});

document.querySelectorAll("[data-admin-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-admin-tab]").forEach((item) => item.classList.toggle("active", item === tab));
    ["overview","products","orders"].forEach((name) => {
      document.querySelector(`#admin-${name}`).hidden = tab.dataset.adminTab !== name;
    });
  });
});

renderProducts();
renderCart();
loadDatabase();
