// routes/listRoutes.js
const express = require('express');
const List = require('../models/list');
const Expense = require('../models/expense');
const User = require('../models/user');
const Recurrence = require('../models/recurrence');
const Category = require('../models/category');
const { authMiddleware, signToken }  = require('../service/authMiddleware');
const { isListMember, requireListAccess } = require('../service/listAccess');
const { signInWithGoogle, GoogleAuthError } = require('../service/googleAuth');

const router = express.Router();

const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

router.post("/createList", authMiddleware, async (req, res) => {
  try {
    const listReq = req.body;
    const userId = req.user; // Get user ID from middleware

    if (!isNonEmptyString(listReq.name)) {
      return res.status(400).send({ message: 'List name is required' });
    }
    const categories = listReq.categories ?? [];
    if (!Array.isArray(categories) || !categories.every((c) => c && isNonEmptyString(c.name))) {
      return res.status(400).send({ message: 'Every category needs a name' });
    }

    // Always create a new recurrence. An ID sent by the client is ignored.
    let recurrenceId;

    if (listReq.recurrence && typeof listReq.recurrence === "object") {
      const newRecurrence = new Recurrence({
        type: listReq.recurrence.type,
        period: listReq.recurrence.period,
        interval: listReq.recurrence.interval,
        startDate: listReq.recurrence.startDate,
        endDate: listReq.recurrence.endDate,
      });

      const savedRecurrence = await newRecurrence.save();
      recurrenceId = savedRecurrence._id;
    }

    // Always create new categories. An ID sent by the client is ignored, otherwise
    // a list could be attached to categories that belong to someone else's list.
    const categoryIds = await Promise.all(
      categories.map(async (category) => {
        const savedCategory = await new Category({
          name: category.name,
          budget: category.budget || 0,
        }).save();
        return savedCategory._id;
      })
    );

    // Create & Save List
    const list = new List({
      name: listReq.name,
      budget: listReq.budget,
      categories: categoryIds, // Store only IDs
      recurrence: recurrenceId,
      createdBy: userId,
    });

    await list.save();

    // Send the created list as a response
    res.status(201).send(list);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: "An error occurred while creating the list." });
  }
});

router.get('/getlists/:userId', authMiddleware, async (req, res) => {
  const userId = req.user;

  try {
    // Fetch lists along with recurrence and expenses
    const lists = await List.find({
      $or: [{ createdBy: userId }, { sharedWith: userId }]
    })
      .populate('createdBy')
      .populate('sharedWith')
      .populate({
        path: 'recurrence'
      }) // Include recurrence details
      .populate({
        path: 'expenses',
        populate: [
          { path: 'createdBy', model: 'User' }, // Populate createdBy in Expense
          { path: 'category', model: 'Category' } // Populate category in Expense
        ]
      })
      .populate('categories');

    // Always return all expenses for each list
    // The frontend will handle filtering by period if needed
    res.send(lists);
  } catch (error) {
    console.error('Error fetching lists:', error);
    res.status(500).send({ message: 'Error fetching lists' });
  }
});

// Only the owner of a list can share it.
router.post('/lists/:listId/share', authMiddleware, requireListAccess({ ownerOnly: true }), async (req, res) => {
  try {
    const { listId } = req.params;
    const { userId } = req.body; // `userId` contains the email of the user to share with

    if (!isNonEmptyString(userId)) {
      return res.status(400).send({ error: 'An email is required.' });
    }

    // Find the user by email (passed in `userId`)
    const user = await User.findOne({ email: userId });
    if (!user) {
      return res.status(404).send({ error: 'User with this email not found.' });
    }

    // Update the list's sharedWith array
    const list = await List.findByIdAndUpdate(
      listId,
      { $addToSet: { sharedWith: user._id } }, // Avoid duplicates
      { new: true }
    ).populate('sharedWith', 'email name'); // Populate sharedWith with user details for confirmation

    // Optionally add the list to the user's sharedLists array
    await User.findByIdAndUpdate(
      user._id,
      { $addToSet: { sharedLists: listId } }, // Avoid duplicates
      { new: true }
    );

    res.status(200).send(list);
  } catch (error) {
    console.error('Error sharing the list:', error);
    res.status(500).send({ error: 'Internal Server Error' });
  }
});


router.post('/expenses', authMiddleware, requireListAccess({ listIdFrom: (req) => req.body.listId }), async (req, res) => {
  const expenseReq = req.body;
  const userId = req.user;

  try {
    const amount = parseFloat(expenseReq.amount);
    if (!Number.isFinite(amount)) {
      return res.status(400).send({ message: 'A valid amount is required' });
    }

    const listSearch = await req.list.populate('categories');

    // Find the category ID by matching the category name in the list's categories
    const category = listSearch.categories.find(cat => cat.name === expenseReq.category?.name);
    if (!category) {
        return res.status(400).send({ message: 'Category not found in the list' });
    }

    // Create the expense with the category ID
    const expense = new Expense({
        description: expenseReq.description,
        amount,
        date: expenseReq.date ? new Date(expenseReq.date + 'T12:00:00.000Z') : new Date(),
        listId: listSearch._id,
        createdBy: userId,
        category: category._id, // Use the found category ID
    });

    // Save the expense
    await expense.save();

    // Add the expense ID to the list's expenses array
    listSearch.expenses.push(expense._id);
    await listSearch.save();

    // Populate the category and createdBy fields in the expense document
    const populatedExpense = await Expense.findById(expense._id)
    .populate('category') // Populate the category field
    .populate('createdBy'); // Populate the createdBy field

    // Send the populated expense as the response
    res.status(201).send(populatedExpense);
  } catch (error) {
    console.error('Error creating expense:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

router.get('/expenses/:listId', authMiddleware, requireListAccess(), async (req, res) => {
  try {
    const expenses = await Expense.find({ listId: req.list._id });
    res.send(expenses);
  } catch (error) {
    console.error('Error fetching expenses:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

// Delete an expense from a list
router.delete('/expenses/:expenseId', authMiddleware, async (req, res) => {
  try {
    const { expenseId } = req.params;
    const userId = req.user;

    // Find the expense and populate the list to check access
    const expense = await Expense.findById(expenseId).populate('listId');

    if (!expense) {
      return res.status(404).send({ message: 'Expense not found' });
    }

    // Only people who can use the list may delete its expenses
    if (!expense.listId || !isListMember(expense.listId, userId)) {
      return res.status(403).send({ message: 'Access denied' });
    }

    // Remove the expense ID from the list's expenses array
    await List.findByIdAndUpdate(
      expense.listId._id,
      { $pull: { expenses: expenseId } }
    );

    // Delete the expense
    await Expense.findByIdAndDelete(expenseId);

    res.status(200).send({ message: 'Expense deleted successfully' });
  } catch (error) {
    console.error('Error deleting expense:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

// Update an expense
router.put('/expenses/:expenseId', authMiddleware, async (req, res) => {
  try {
    const { expenseId } = req.params;
    const { description, amount, category, date } = req.body;
    const userId = req.user;

    // Validate input
    if (!isNonEmptyString(description) || !amount || !category || !date) {
      return res.status(400).send({ message: 'All fields are required' });
    }

    // Find the expense and populate the list to check access
    const expense = await Expense.findById(expenseId).populate('listId');

    if (!expense) {
      return res.status(404).send({ message: 'Expense not found' });
    }

    // Only people who can use the list may update its expenses
    if (!expense.listId || !isListMember(expense.listId, userId)) {
      return res.status(403).send({ message: 'Access denied' });
    }

    // Find the category ID by matching the category name in the list's categories
    const list = await List.findById(expense.listId._id).populate('categories');
    const categoryObj = list.categories.find(cat => cat.name === category.name);
    if (!categoryObj) {
      return res.status(400).send({ message: 'Category not found in the list' });
    }

    // Update the expense
    const updatedExpense = await Expense.findByIdAndUpdate(
      expenseId,
      {
        description: description.trim(),
        amount: parseFloat(amount),
        category: categoryObj._id,
        date: new Date(date + 'T12:00:00.000Z')
      },
      { new: true }
    ).populate('category').populate('createdBy');

    res.status(200).send(updatedExpense);
  } catch (error) {
    console.error('Error updating expense:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

// Add a new category to a specific list
router.post('/lists/:listId/categories', authMiddleware, requireListAccess(), async (req, res) => {
  try {
    const category = req.body.category;

    // Validate input
    if (!category || !isNonEmptyString(category.name)) {
      return res.status(400).send({ message: 'Category name is required' });
    }

    const list = await req.list.populate('categories');

    // Check if category with same name already exists in this list
    const existingCategory = list.categories.find(cat => cat.name === category.name);
    if (existingCategory) {
      return res.status(400).send({ message: 'Category with this name already exists in the list' });
    }

    // Create new category
    const savedCategory = await new Category({
      name: category.name,
      budget: category.budget || 0,
    }).save();

    // Add category to list
    list.categories.push(savedCategory._id);
    await list.save();

    // Return the created category
    res.status(201).send(savedCategory);
  } catch (error) {
    console.error('Error adding category:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

// Delete a category from a list
router.delete('/lists/:listId/categories/:categoryId', authMiddleware, requireListAccess(), async (req, res) => {
  try {
    const { listId, categoryId } = req.params;
    const list = req.list;

    // Check if category exists in MongoDB (not just in the list)
    const category = await Category.findById(categoryId);
    if (!category) {
      return res.status(404).send({ message: 'Category not found' });
    }

    // Check if category exists in the list's categories array
    if (!list.categories.includes(categoryId)) {
      return res.status(400).send({ message: 'Category not associated with this list' });
    }

    // Remove category from list
    list.categories.pull(categoryId);
    await list.save();

    // Delete all expenses associated with this category in this list
    await Expense.deleteMany({
      listId: list._id,
      category: categoryId
    });

    // Delete the category itself (only if not used in other lists)
    const isUsedInOtherLists = await List.exists({
      _id: { $ne: listId },
      categories: categoryId
    });

    if (!isUsedInOtherLists) {
      await Category.findByIdAndDelete(categoryId);
    }

    res.status(200).send({
      message: 'Category removed from list successfully',
      categoryDeleted: !isUsedInOtherLists
    });
  } catch (error) {
    console.error('Error deleting category:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

// Update a category in a list
router.put('/lists/:listId/categories/:categoryId', authMiddleware, requireListAccess(), async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { name, budget } = req.body;
    const list = req.list;

    // Validate input
    if (!isNonEmptyString(name) || budget === undefined) {
      return res.status(400).send({ message: 'Category name and budget are required' });
    }

    // Check if category exists in MongoDB
    const category = await Category.findById(categoryId);
    if (!category) {
      return res.status(404).send({ message: 'Category not found' });
    }

    // Check if category exists in the list's categories array
    if (!list.categories.includes(categoryId)) {
      return res.status(400).send({ message: 'Category not associated with this list' });
    }

    // Check if new name conflicts with existing categories in this list
    const existingCategory = list.categories.find(cat =>
      cat.toString() !== categoryId && cat.name === name
    );
    if (existingCategory) {
      return res.status(400).send({ message: 'Category with this name already exists in the list' });
    }

    // Update the category
    const updatedCategory = await Category.findByIdAndUpdate(
      categoryId,
      { name, budget },
      { new: true }
    );

    res.status(200).send(updatedCategory);
  } catch (error) {
    console.error('Error updating category:', error);
    res.status(500).send({ message: 'Internal server error' });
  }
});

router.post('/auth/google/callback', async (req, res) => {
  const { code, redirect_uri } = req.body;

  if (!isNonEmptyString(code) || !isNonEmptyString(redirect_uri)) {
    return res.status(400).json({ message: 'A code and a redirect URI are required' });
  }

  try {
    const user = await signInWithGoogle(code, redirect_uri);
    const token = signToken(user);
    res.json({ user, token });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(400).json({ message: error.message });
    }
    console.error('Google sign-in failed:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
